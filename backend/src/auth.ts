// The Better Auth instance: GitHub and Google, a passkey as the emergency way in (#54), owner-only or open sign-up with roles (#97), one session cookie for every app subdomain
// (ADR-0015 in sirloinbh/project-standards).
import { passkey } from '@better-auth/passkey';
import { betterAuth, type BetterAuthOptions } from 'better-auth';
import { APIError, createAuthMiddleware, getIP, getSessionFromCtx, isAPIError } from 'better-auth/api';
import { customSession } from 'better-auth/plugins';
import type { PlanReader } from './plan-reader.js';
import { createSignupLimiter, type SignupLimits } from './signup-limit.js';
import type { EmitSecurityEvent } from './security-events.js';
import { notifyUserDeleted } from './app-events.js';
import { consentTable } from './consent.js';
import { type AuthMode, isAllowedEmail, newUserProblem, REFUSALS, type RefusalReason, roleFor } from './rules.js';
import { consoleSignInLog, maskEmail, type SignInLog } from './signin-log.js';

export type AuthConfig = {
  /** https://auth.<root domain> */
  baseURL: string;
  rootDomain: string;
  secret: string;
  /** The owner emails. In owner-only mode they are the only emails that may sign in; in open mode they get the owner role. */
  allowedEmails: string[];
  /** owner-only (default) or open sign-up (ADR-0033, #97). */
  mode?: AuthMode;
  /** Where `user.deleted` is posted (private app addresses) and the shared secret. */
  appEventUrls?: string[];
  appEventSecret?: string;
  /** Service token of the internal API (suspend and restore); unset turns the API off. */
  internalToken?: string | undefined;
  /** Reads the user's plan from shared-billing into the session (#1625); omitted keeps the stored plan, `free`. */
  planReader?: PlanReader | undefined;
  /** Where security events go (#112); omitted means none are sent. */
  securityEvent?: EmitSecurityEvent | undefined;
  /** New sign-ups per IP per hour and per day in open mode (#114); omitted means no limit. */
  signupLimits?: SignupLimits | undefined;
  github: { clientId: string; clientSecret: string };
  google: { clientId: string; clientSecret: string };
  /** Secure cookies and the parent-domain cookie are for the real HTTPS address only. */
  production: boolean;
};

const DAY = 24 * 60 * 60;

/**
 * Session settings (seconds), written out instead of left to Better Auth's defaults (#39).
 * - expiresIn: the browser's session cookie is set once at sign-in with this lifetime. Apps check the
 *   session server-to-server and do not pass refreshed cookies back to the browser, so in practice the
 *   owner signs in again after this long.
 * - updateAge: a session used after this long gets its database expiry moved forward.
 * - cookieCache: off. It would only save database reads for its maxAge after sign-in (the apps never
 *   hand the refreshed cache cookie to the browser), it would keep a revoked session usable for that
 *   long, and @sirloinbh/auth-client already caches each successful check for 30 seconds.
 */
export const SESSION = { expiresIn: 30 * DAY, updateAge: DAY, cookieCache: { enabled: false } } as const;

/**
 * The header with the client IP. The server's nginx sets X-Real-IP to the address it accepted the
 * connection from, replacing any value the client sent. X-Forwarded-For is not used: nginx appends to
 * what the client sent, so its first entry can be forged. Only nginx and the app containers on the
 * shared-auth Docker network can reach the API (the port is published on 127.0.0.1).
 */
export const CLIENT_IP_HEADER = 'x-real-ip';

/**
 * Request limits per client IP and path (#37). The counts are kept in the database (`rateLimit` table, #33), so a
 * restart or deploy does not reset an attacker's count. Paths are relative to /api/auth.
 */
export const RATE_LIMIT = {
  window: 60,
  max: 100,
  rules: {
    // Starting a GitHub or Google sign-in, linking the other one, and the provider callbacks.
    '/sign-in/*': { window: 60, max: 10 },
    '/link-social': { window: 60, max: 10 },
    '/callback/*': { window: 60, max: 10 },
    // Passkey options, registration, sign-in, and deletion (#54).
    '/passkey/*': { window: 60, max: 10 },
  },
} as const;

/**
 * App APIs check sessions server-to-server over the Docker network (@sirloinbh/auth-client), without
 * X-Real-IP. Those calls would all share one count, so one busy app could lock every app out; they are
 * not limited. A request through nginx always has X-Real-IP, so a browser cannot skip the limit.
 */
const internalSessionCheck = (request: Request, rule: { window: number; max: number }) =>
  request.headers.get(CLIENT_IP_HEADER) ? rule : (false as const);

/** Undefined is left out of an insert and of an update, so a token is never written (#161). */
const NO_PROVIDER_TOKENS = { accessToken: undefined, refreshToken: undefined, idToken: undefined };

/**
 * A refusal from a hook. The OAuth callback redirects to the errorCallbackURL only when the error has a
 * code (without one the browser would get a bare 403), and puts the code in it: /sign-in?error=<reason>.
 * The sign-in page maps the reason to its message (#44).
 */
const refused = (reason: RefusalReason) => new APIError('FORBIDDEN', { code: reason, message: REFUSALS[reason] });

/** Looks up a user's email by user id; null when the user does not exist. */
export type FindUserEmail = (userId: string) => Promise<string | null>;

/** True when the user is suspended (#106). */
export type IsSuspended = (userId: string) => Promise<boolean>;

/** Whether a session is younger than Better Auth's freshAge (seconds; 0 turns the check off). */
export const isFreshSession = (createdAt: Date | string, freshAge: number) => freshAge === 0 || Date.now() - new Date(createdAt).getTime() < freshAge * 1000;

/** The endpoint context Better Auth passes to a database hook; null outside a request. */
type HookContext = { path?: string; params?: Record<string, string | undefined>; headers?: Headers; request?: Request } | null | undefined;

/** The OAuth callback is /callback/:id, so the provider is the id parameter; a passkey sign-in is /passkey/verify-authentication. */
/** The request ID requestLog set on the request (#64); absent outside a request. */
const requestIdOf = (headers: Headers | undefined) => {
  const requestId = headers?.get('x-request-id');
  return requestId ? { requestId } : {};
};

/** The fields of a client address that go into an event. */
const pick = (c: { ip: string | null; userAgent: string | null }) => ({ ip: c.ip, userAgent: c.userAgent });

/** Endpoint paths that report an event when they succeed. */
const PATH_EVENTS: Record<string, string> = {
  '/passkey/verify-registration': 'passkey.added',
  '/passkey/delete-passkey': 'passkey.removed',
  '/revoke-session': 'session.revoked',
  '/revoke-sessions': 'session.revoked_all',
  '/revoke-other-sessions': 'session.revoked_others',
  '/sign-out': 'session.signed_out',
};

const providerOf = (ctx: HookContext) => (ctx?.path?.startsWith('/passkey/') ? 'passkey' : (ctx?.params?.id ?? 'unknown'));

export function authOptions(
  config: AuthConfig,
  database: BetterAuthOptions['database'],
  countUsers: () => Promise<number>,
  findUserEmail: FindUserEmail,
  signInLog: SignInLog = consoleSignInLog,
  isSuspended: IsSuspended = async () => false,
): BetterAuthOptions {
  // Read the client address the way Better Auth does for the session row, so every line agrees.
  const client = (ctx: HookContext) => {
    const headers = ctx?.headers ?? ctx?.request?.headers;
    return { ip: headers ? getIP(headers, options) : null, userAgent: headers?.get('user-agent') ?? null, ...requestIdOf(headers) };
  };
  const signups = config.signupLimits ? createSignupLimiter(config.signupLimits) : null;
  const emit = (type: string, ctx: HookContext, fields: { userId?: string; details?: Record<string, unknown> } = {}) => config.securityEvent?.({ type, ...fields, ...pick(client(ctx)) });
  const options: BetterAuthOptions = {
    appName: 'daysofme sign-in',
    baseURL: config.baseURL,
    secret: config.secret,
    database,
    session: { expiresIn: SESSION.expiresIn, updateAge: SESSION.updateAge, cookieCache: { ...SESSION.cookieCache } },
    // Better Auth's own update-user takes name and image as sent, skipping the checks of /account/profile and /account/avatar (#139).
    // The pages use those two routes; the server-side adapter calls do not go through this list.
    disabledPaths: ['/update-user'],
    // Sign-in is through GitHub, Google, or a passkey registered on /account; there are no passwords.
    emailAndPassword: { enabled: false },
    socialProviders: {
      github: { clientId: config.github.clientId, clientSecret: config.github.clientSecret },
      google: { clientId: config.google.clientId, clientSecret: config.google.clientSecret },
    },
    user: {
      // The role is set here only (input: false), never from a request: ALLOWED_EMAILS is the owner list.
      // plan stays free here; the session shows shared-billing's plan instead (plan-reader.ts, #1625); consentVersion is empty until the consent gate (#1593) records one.
      additionalFields: {
        role: { type: 'string', required: false, defaultValue: 'user', input: false },
        plan: { type: 'string', required: false, defaultValue: 'free', input: false },
        consentVersion: { type: 'string', required: false, input: false },
        // The version of the separate sensitive-data consent (health and body data), empty when not given or withdrawn.
        sensitiveConsent: { type: 'string', required: false, input: false },
        // A suspension (#106): set only through the internal API. Sessions are deleted and new ones refused until restored.
        // Set only through POST /account/profile (profile.ts); apps assume Seoul and Korean unless the user changed them.
        timeZone: { type: 'string', required: false, defaultValue: 'Asia/Seoul', input: false },
        locale: { type: 'string', required: false, defaultValue: 'ko', input: false },
        suspendedAt: { type: 'date', required: false, input: false },
        suspendedReason: { type: 'string', required: false, input: false },
      },
      // A user may delete their own account; the owner may not, so the owner cannot lose the sign-in by a click.
      deleteUser: {
        enabled: true,
        beforeDelete: async (user) => {
          if ((user as { role?: string }).role === 'owner') throw new APIError('FORBIDDEN', { message: 'The owner account cannot be deleted here.' });
        },
        afterDelete: async (user) => {
          const apps = (config.appEventUrls ?? []).length;
          const failures = await notifyUserDeleted({ urls: config.appEventUrls ?? [], secret: config.appEventSecret ?? '' }, user.id);
          config.securityEvent?.({ type: 'account.deleted', userId: user.id, details: { apps, failures: failures.length } });
          // A warning also without a receiver: the user's data then stays in the apps, which someone has to know (#151).
          console.log(JSON.stringify({ time: new Date().toISOString(), level: failures.length || !apps ? 'warn' : 'info', event: 'user_deleted', userId: user.id, apps, failures }));
        },
      },
    },
    account: {
      // The owner's GitHub and Google emails differ, so the second provider is linked explicitly from /account. That is the only
      // way to add one: a sign-in is never attached to an existing user by matching address, and a link needs a verified email.
      accountLinking: { enabled: true, disableImplicitLinking: true, allowDifferentEmails: true },
    },
    databaseHooks: {
      user: {
        create: {
          after: async (user, ctx) => {
            emit('sign_up', ctx, { userId: user.id, details: { provider: providerOf(ctx), role: (user as { role?: string }).role ?? 'user' } });
          },
          before: async (user, ctx) => {
            // The email decides the role and who may sign up, so only one the provider verified counts.
            if (user.emailVerified !== true) {
              signInLog({ outcome: 'refused_unverified_email', provider: providerOf(ctx), email: maskEmail(user.email), ...client(ctx) });
              throw refused('email_unverified');
            }
            // Open sign-up is limited per IP and per day; the owner is never refused (#114).
            if (config.mode === 'open' && signups && roleFor(user.email, config.allowedEmails) !== 'owner') {
              const limit = signups.take(client(ctx).ip);
              if (limit) {
                signInLog({ outcome: 'refused_signup_limited', provider: providerOf(ctx), email: maskEmail(user.email), ...client(ctx) });
                emit('sign_up.refused', ctx, { details: { limit, provider: providerOf(ctx) } });
                throw refused('signup_limited');
              }
            }
            const role = roleFor(user.email, config.allowedEmails);
            const problem = newUserProblem(user.email, config.allowedEmails, config.mode === 'open' ? 0 : await countUsers(), config.mode);
            if (!problem) return { data: { ...user, role } };
            const outcome = problem.reason === 'second_user' ? 'refused_second_user' : 'refused_not_allowed';
            signInLog({ outcome, provider: providerOf(ctx), email: maskEmail(user.email), ...client(ctx) });
            throw refused(problem.reason);
          },
        },
      },
      account: {
        // The service only needs the provider account ID, so the provider's tokens are not stored (#161).
        create: { before: async () => ({ data: NO_PROVIDER_TOKENS }), after: async (account, ctx) => void emit('provider.linked', ctx, { userId: account.userId, details: { provider: account.providerId } }) },
        update: { before: async () => ({ data: NO_PROVIDER_TOKENS }) },
        delete: { after: async (account, ctx) => void (account && emit('provider.unlinked', ctx, { userId: account.userId, details: { provider: account.providerId } })) },
      },
      session: {
        create: {
          // In owner-only mode ALLOWED_EMAILS is checked again at every sign-in, so removing an email locks that user out.
          before: async (session, ctx) => {
            if (await isSuspended(session.userId)) {
              signInLog({ outcome: 'refused_suspended', provider: providerOf(ctx), userId: session.userId, ...client(ctx) });
              throw refused('suspended');
            }
            if (config.mode === 'open') return;
            if (!isAllowedEmail(await findUserEmail(session.userId), config.allowedEmails)) {
              signInLog({ outcome: 'refused_not_allowed', provider: providerOf(ctx), userId: session.userId, ...client(ctx) });
              throw refused('not_allowed');
            }
          },
          // Only a sign-in creates a session here (linking a provider and refreshing do not).
          after: async (session, ctx) => {
            const headers = ctx?.headers ?? ctx?.request?.headers;
            signInLog({ outcome: 'success', provider: providerOf(ctx), userId: session.userId, ip: session.ipAddress ?? null, userAgent: session.userAgent ?? null, ...requestIdOf(headers) });
          },
        },
      },
    },
    // Passkey and session changes are endpoint calls, so they are reported from an after hook on the path (#112).
    hooks: {
      // Linking adds a lasting way into the account, so it needs a sign-in from the last day, as unlinking does.
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== '/link-social') return;
        const session = await getSessionFromCtx(ctx);
        // Without a session the endpoint answers 401 itself.
        if (session && !isFreshSession(session.session.createdAt, ctx.context.sessionConfig.freshAge)) {
          throw new APIError('FORBIDDEN', { code: 'SESSION_NOT_FRESH', message: 'Sign in again: this needs a sign-in from the last day.' });
        }
      }),
      after: createAuthMiddleware(async (ctx) => {
        if (isAPIError(ctx.context.returned)) return;
        const userId = ctx.context.session?.user.id ?? ctx.context.newSession?.user.id;
        const event = PATH_EVENTS[ctx.path];
        if (event) emit(event, { path: ctx.path, headers: ctx.headers ?? ctx.request?.headers } as HookContext, { ...(userId ? { userId } : {}) });
      }),
    },
    plugins: [
      // The consent records (#103).
      consentTable,
      // The plan in the session comes from shared-billing, not from the user row (#1625). Billing down means `free`.
      ...(config.planReader ? [customSession(async ({ user, session }) => ({ user: { ...user, plan: await config.planReader!(user.id) }, session }))] : []),
      // A passkey works only on this service's host (the relying party), so the browser offers it only on
      // the auth pages. Registering one needs a signed-in session (the plugin's default). Its sign-in creates
      // the session through the hooks above, so the allow list still applies.
      passkey({ rpID: new URL(config.baseURL).hostname, rpName: 'daysofme', origin: new URL(config.baseURL).origin }),
    ],
    // Callbacks may return to this service or any app under the root domain.
    trustedOrigins: [config.baseURL, `https://*.${config.rootDomain}`],
    rateLimit: {
      enabled: true,
      storage: 'database',
      window: RATE_LIMIT.window,
      max: RATE_LIMIT.max,
      customRules: { ...RATE_LIMIT.rules, '/get-session': internalSessionCheck },
    },
    advanced: {
      ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER] },
      // @sirloinbh/auth-client reads (__Secure-)sirloinbh.session_token.
      cookiePrefix: 'sirloinbh',
      useSecureCookies: config.production,
      crossSubDomainCookies: { enabled: config.production, domain: config.rootDomain },
      // Pinned, although they are Better Auth's defaults: a library change must not weaken the one gate (ASVS V3, #88).
      defaultCookieAttributes: { httpOnly: true, sameSite: 'lax' },
    },
    telemetry: { enabled: false },
  };
  return options;
}

export function createAuth(
  config: AuthConfig,
  database: BetterAuthOptions['database'],
  countUsers: () => Promise<number>,
  signInLog: SignInLog = consoleSignInLog,
) {
  const findUserEmail: FindUserEmail = async (userId) => (await (await auth.$context).internalAdapter.findUserById(userId))?.email ?? null;
  const isSuspended: IsSuspended = async (userId) => !!((await (await auth.$context).internalAdapter.findUserById(userId)) as { suspendedAt?: unknown } | null)?.suspendedAt;
  const auth = betterAuth(authOptions(config, database, countUsers, findUserEmail, signInLog, isSuspended));
  return auth;
}

/**
 * Whether Better Auth has an endpoint at this path (relative to /api/auth). Its rate limit runs before its router and writes
 * one row per IP and path, so a path that does not exist must not reach it (#155). Paths with a parameter are left out,
 * because any value would make a row: only the callbacks of the two providers are real, and password resets are not used.
 */
export function endpointPaths(auth: Auth): (path: string) => boolean {
  const paths = new Set(['/callback/github', '/callback/google']);
  for (const endpoint of Object.values(auth.api) as { path?: string }[]) if (endpoint.path && !endpoint.path.includes(':')) paths.add(endpoint.path);
  return (path) => paths.has(path);
}

/** More sessions than one person has; without a limit Better Auth's adapter returns 100 rows in no order. */
const MAX_SESSIONS = 1000;

export type ActiveSession = { id: string; token: string; userId: string; expiresAt: Date; createdAt: Date; updatedAt: Date; ipAddress?: string | null; userAgent?: string | null };

/** The user's sessions that have not expired, last used first. Better Auth's listSessions also counts expired rows towards its 100 (#155). */
export async function activeSessions(auth: Auth, userId: string): Promise<ActiveSession[]> {
  return (await auth.$context).adapter.findMany<ActiveSession>({
    model: 'session',
    where: [{ field: 'userId', value: userId }, { field: 'expiresAt', operator: 'gt', value: new Date() }],
    sortBy: { field: 'updatedAt', direction: 'desc' },
    limit: MAX_SESSIONS,
  });
}

const USER_PAGE = 100;

/**
 * Reads every user, one page at a time. `listUsers()` with no limit gets Better Auth's default of 100
 * rows, so a table past 100 users would be read only in part. All pages are read before the caller
 * changes any row, so an update cannot move a row between pages.
 */
export async function listAllUsers(auth: Auth) {
  const { internalAdapter } = await auth.$context;
  const users = [];
  for (let offset = 0; ; offset += USER_PAGE) {
    const page = await internalAdapter.listUsers(USER_PAGE, offset, { field: 'createdAt', direction: 'asc' });
    users.push(...page);
    if (page.length < USER_PAGE) return users;
  }
}

/**
 * Deletes the sessions of users whose email is no longer in ALLOWED_EMAILS. Run on start: changing
 * ALLOWED_EMAILS needs a restart, so a removed email loses its open sessions with that restart.
 * Returns how many users lost their sessions.
 */
export async function revokeRemovedUsers(auth: Auth, allowedEmails: string[]): Promise<number> {
  const { internalAdapter } = await auth.$context;
  const removed = (await listAllUsers(auth)).filter((u) => !isAllowedEmail(u.email, allowedEmails));
  for (const user of removed) await internalAdapter.deleteUserSessions(user.id);
  return removed.length;
}

/**
 * Sets every user's role from ALLOWED_EMAILS: the owner role for a listed email, otherwise user. Run on
 * start, so rows from before roles existed (no role) get one, and a change to the list takes effect with
 * the restart. Returns how many users changed.
 */
export async function syncRoles(auth: Auth, allowedEmails: string[]): Promise<number> {
  const { internalAdapter } = await auth.$context;
  let changed = 0;
  for (const user of await listAllUsers(auth)) {
    const role = roleFor(user.email, allowedEmails);
    if ((user as { role?: string }).role === role) continue;
    await internalAdapter.updateUser(user.id, { role });
    changed += 1;
  }
  return changed;
}

export type Auth = ReturnType<typeof createAuth>;
