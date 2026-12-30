import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import express from 'express';
import { fromNodeHeaders, toNodeHandler } from 'better-auth/node';
import { appMode, appSensitive, returnMode, returnName } from './apps.js';
import { CONSENT_VERSION, type ConsentRow, gateProblem } from './consent.js';
import { activeSessions, type Auth, endpointPaths, CLIENT_IP_HEADER, isFreshSession } from './auth.js';
import { describeDevice } from './devices.js';
import { aboutPage, accountPage, consentPage, FORM_SCRIPT, PASSKEY_SCRIPT, privacyPage, termsPage, privateAppPage, type PasskeyRow, SCRIPT, type SessionRow, signInPage, signOutPage } from './pages.js';
import { checkProfile } from './profile.js';
import type { EmitSecurityEvent } from './security-events.js';
import { createRateLimitEvents, type RateLimitEvents } from './rate-limit-events.js';
import { CONSENT_LIMIT, createLimiter, type Limiter, PAGE_LIMITS } from './request-limits.js';
import type { LegalInfo } from './legal.js';
import { internalRouter } from './suspension.js';
import { type AvatarStore, checkAvatar, MAX_AVATAR_BYTES, memoryAvatarStore } from './avatar.js';
import type { AiUsageReader } from './ai-usage.js';
import type { PaymentsReader } from './billing-payments.js';
import type { PlanReader } from './plan-reader.js';
import type { AppSummariesReader } from './app-summaries.js';
import { stripMetadata } from './image-metadata.js';
import { requestErrorLine, requestLog } from './request-log.js';
import { renewSessionCookie } from './session-cookie.js';
import { linkErrorMessage, refusalMessage, safeReturnTo } from './rules.js';
import { STYLES } from './styles.js';

/**
 * The Content-Security-Policy of every response (#38): only this service's own files and endpoints. The
 * pages load /assets/pages.css and /assets/pages.js and have no inline code; the buttons fetch this
 * service's endpoints and then navigate (which the policy does not limit) to GitHub, Google, or an app.
 */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self'",
  "connect-src 'self'",
  "form-action 'self'",
  "base-uri 'none'",
  "object-src 'none'",
  "frame-ancestors 'none'",
].join('; ');

// The browser half of the passkey flow (#54), served from the installed package instead of a CDN.
const WEBAUTHN_JS = readFileSync(join(dirname(createRequire(import.meta.url).resolve('@simplewebauthn/browser')), '..', 'dist', 'bundle', 'index.umd.min.js'), 'utf8');

export type AppOptions = { baseURL: string; rootDomain: string; ping: () => Promise<void>; consentVersion?: string; internalToken?: string | undefined; securityEvent?: EmitSecurityEvent | undefined; rateLimits?: RateLimitEvents | undefined; legal?: LegalInfo; aiUsage?: AiUsageReader | undefined; appSummaries?: AppSummariesReader | undefined; avatars?: AvatarStore | undefined; payments?: PaymentsReader | undefined; donateUrl?: string | undefined; planReader?: PlanReader | undefined; appsDelete?: boolean };

export function createApp(auth: Auth, { baseURL, rootDomain, ping, consentVersion = CONSENT_VERSION, internalToken, securityEvent, rateLimits = createRateLimitEvents((event) => securityEvent?.(event)), legal = { operator: null, officerName: null, contactEmail: null }, aiUsage, appSummaries, avatars = memoryAvatarStore(), payments: paymentsReader, donateUrl, planReader, appsDelete = false }: AppOptions) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 'loopback');
  app.use((_req, res, next) => {
    res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'Content-Security-Policy': CONTENT_SECURITY_POLICY, 'Cache-Control': 'no-store' });
    next();
  });

  // Before the request log: the Compose healthcheck calls it every 60 seconds (docs/logging.md allows
  // only the health check first).
  app.get('/api/health', async (_req, res) => {
    try {
      await ping();
      res.json({ status: 'ok' });
    } catch {
      res.status(503).json({ status: 'db_unavailable' });
    }
  });

  // One line per request with its ID (#64), before Better Auth and every page.
  app.use(requestLog);

  // Suspend and restore, for shared-security only (#106): private network and a service token.
  app.use('/internal', internalRouter(auth, internalToken, undefined, securityEvent, planReader));

  // A session check from the private network (no X-Real-IP, which the public proxy always sets) is gated here; a request
  // through the proxy is a browser's and goes straight to Better Auth and its rate limit. An app's check names the app in
  // X-Sirloinbh-App (@sirloinbh/auth-client). Before Better Auth answers it,
  // the gate refuses (403) a signed-in user the app must not serve: a non-owner for an owner-only app (#101), a user
  // who has not accepted the current terms (#103), or one without the sensitive-data consent for an app with health
  // data. A check without the name gets the consent check too, and is logged so its caller can be found.
  app.get('/api/auth/get-session', async (req, res, next) => {
    if (req.get(CLIENT_IP_HEADER)) return next();
    const name = req.get('x-sirloinbh-app');
    const current = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
    if (!current) return next();
    if (!name) console.log(JSON.stringify({ time: new Date().toISOString(), level: 'info', event: 'session_check_without_app', requestId: req.get('x-request-id') }));
    const user = current.user as { role?: string | null; consentVersion?: string | null; sensitiveConsent?: string | null };
    if (appMode(name) === 'owner-only' && user.role !== 'owner') return void res.status(403).json({ error: 'owner_only' });
    const problem = gateProblem(user, { sensitive: appSensitive(name) }, consentVersion);
    if (problem) return void res.status(403).json({ error: problem });
    next();
  });

  // A 429 from Better Auth's rate limit is counted for the security events (#33): facts only, no query string or body.
  app.use('/api/auth', (req, res, next) => {
    const path = `${req.baseUrl}${req.path}`;
    res.on('finish', () => {
      if (res.statusCode === 429) rateLimits.hit(req.get('x-real-ip') ?? null, path);
    });
    next();
  });
  // An unknown path is answered here: Better Auth would first write a rate-limit row for it (#155). The mount path is compared
  // too, because Express also matches /API/auth, which Better Auth counts as another path.
  const isEndpoint = endpointPaths(auth);
  app.use('/api/auth', (req, res, next) => {
    if (req.baseUrl === '/api/auth' && isEndpoint(req.path)) return next();
    res.status(404).json({ message: 'Not found' });
  });
  // Better Auth reads the raw body itself, so it is mounted before any body parser.
  app.all('/api/auth/*splat', toNodeHandler(auth));


  // The routes below are outside Better Auth's rate limit. As there, a request from the private network (no X-Real-IP,
  // which the proxy always sets) is not limited.
  const tooMany = (req: express.Request, res: express.Response, wait: number) => {
    rateLimits.hit(req.get('x-real-ip') ?? null, `${req.baseUrl}${req.path}`.replace(/\/$/, ''));
    res.status(429).set('Retry-After', String(wait)).json({ message: 'Too many requests. Wait a little and try again.' });
  };
  const perIp = (limit: Limiter) => (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const ip = req.get('x-real-ip');
    const wait = ip ? limit(ip) : 0;
    if (wait) return void tooMany(req, res, wait);
    next();
  };
  app.use('/account', perIp(createLimiter({ max: PAGE_LIMITS.account })));
  app.use('/avatars', perIp(createLimiter({ max: PAGE_LIMITS.avatar })));
  app.use(['/sign-in', '/sign-out', '/consent', '/about', '/terms', '/privacy'], perIp(createLimiter({ max: PAGE_LIMITS.page })));
  const consentLimit = createLimiter(CONSENT_LIMIT);

  const account = `${baseURL}/account`;
  const query = (v: unknown) => (typeof v === 'string' ? v : undefined);
  const session = (req: express.Request) => auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
  // The browser cookie keeps the lifetime it got at sign-in; the auth pages renew it (#48).
  const renew = async (req: express.Request, res: express.Response, current: { session: { token: string; expiresAt: Date | string } }) =>
    renewSessionCookie(res, (await auth.$context).authCookies.sessionToken, req.headers.cookie, current.session);

  app.get('/sign-in', async (req, res) => {
    const returnTo = safeReturnTo(query(req.query.returnTo), rootDomain, account);
    const current = await session(req);
    if (current) {
      await renew(req, res, current);
      // A signed-in user who has not accepted the current terms goes to the consent page first (#103).
      if (gateProblem(current.user as { role?: string | null; consentVersion?: string | null }, { sensitive: false }, consentVersion) === 'consent_required') return res.redirect(303, `/consent?returnTo=${encodeURIComponent(returnTo)}`);
      // A signed-in non-owner is not sent on to an owner-only app (#101).
      if (returnMode(returnTo) === 'owner-only' && (current.user as { role?: string }).role !== 'owner') return res.status(403).type('html').send(privateAppPage({ appName: returnName(returnTo, baseURL) }));
      return res.redirect(303, returnTo);
    }
    res.type('html').send(signInPage({ baseURL, returnTo, appName: returnName(returnTo, baseURL), error: refusalMessage(query(req.query.error)) }));
  });

  app.get('/account', async (req, res) => {
    // An app links here with its own address in returnTo, and the page links back to it (#158).
    const returnTo = safeReturnTo(query(req.query.returnTo), rootDomain, account);
    const back = new URL(returnTo).origin === new URL(baseURL).origin ? undefined : { url: returnTo, appName: returnName(returnTo, baseURL), here: `${account}?returnTo=${encodeURIComponent(returnTo)}` };
    const current = await session(req);
    if (!current) return res.redirect(303, `/sign-in?returnTo=${encodeURIComponent(back?.here ?? account)}`);
    await renew(req, res, current);
    const accounts = await auth.api.listUserAccounts({ headers: fromNodeHeaders(req.headers) });
    const sessions: SessionRow[] = (await activeSessions(auth, current.user.id)).map((s) => ({ id: s.id, current: s.id === current.session.id, device: describeDevice(s.userAgent), ip: s.ipAddress ?? null, createdAt: s.createdAt, lastUsedAt: s.updatedAt }));
    // Linking, unlinking and deleting need a session younger than freshAge (#43).
    const canUnlink = isFreshSession(current.session.createdAt, (await auth.$context).sessionConfig.freshAge);
    const passkeys = await (await auth.$context).adapter.findMany<PasskeyRow>({ model: 'passkey', where: [{ field: 'userId', value: current.user.id }] });
    const [usage, appUsage, payments] = await Promise.all([aiUsage ? aiUsage(req.headers.cookie) : undefined, appSummaries ? appSummaries(current.user.id) : undefined, paymentsReader ? paymentsReader(current.user.id) : undefined]);
    res.type('html').send(
      accountPage(
        { name: current.user.name ?? null, email: current.user.email, ...(({ role, plan, consentVersion, sensitiveConsent, timeZone, locale }) => ({ role, plan, consentVersion, sensitiveConsent, timeZone, locale }))(current.user as { role?: string; plan?: string; consentVersion?: string; sensitiveConsent?: string; timeZone?: string; locale?: string }) },
        { linked: accounts.map((a) => ({ id: a.id, providerId: a.providerId })), sessions, passkeys, canUnlink, error: linkErrorMessage(query(req.query.error)), aiUsage: usage, appUsage, rootDomain, payments, appsDelete, back, currentConsent: consentVersion, contactEmail: legal.contactEmail, ...(paymentsReader && donateUrl ? { donateUrl } : {}) },
      ),
    );
  });

  // Signs out one other session by its id, so session tokens never reach the page (#42). Better Auth's
  // own endpoints check the Origin of every POST; this route does the same, and takes JSON only, which a
  // cross-site form cannot send.
  app.post('/account/sessions/revoke', express.json({ limit: '1kb' }), async (req, res) => {
    if (req.get('origin') !== new URL(baseURL).origin) return res.status(403).json({ message: 'This request did not come from the account page.' });
    const current = await session(req);
    if (!current) return res.status(401).json({ message: 'Sign in again to manage your sessions.' });
    const id = typeof req.body?.id === 'string' ? req.body.id : '';
    const target = (await activeSessions(auth, current.user.id)).find((s) => s.id === id);
    if (!target) return res.status(404).json({ message: 'That session has already ended.' });
    if (target.id === current.session.id) return res.status(400).json({ message: 'Use Sign out to end the session on this device.' });
    await auth.api.revokeSession({ body: { token: target.token }, headers: fromNodeHeaders(req.headers) });
    res.json({ status: true });
  });

  // The consent page (#103): the terms and privacy policy of the current version, with a separate choice for sensitive data.
  app.get('/consent', async (req, res) => {
    const returnTo = safeReturnTo(query(req.query.returnTo), rootDomain, account);
    const current = await session(req);
    if (!current) return res.redirect(303, `/sign-in?returnTo=${encodeURIComponent(returnTo)}`);
    const user = current.user as { consentVersion?: string | null; sensitiveConsent?: string | null };
    res.type('html').send(consentPage({ returnTo, appName: returnName(returnTo, baseURL), version: consentVersion, accepted: user.consentVersion === consentVersion, sensitive: user.sensitiveConsent === consentVersion, earlierSensitive: !!user.sensitiveConsent && user.sensitiveConsent !== consentVersion }));
  });

  // The user's own account data as a download (#116). No token, no secret: only what the account page already shows,
  // plus the consent records. Each app adds its own export later.
  app.get('/account/export', async (req, res) => {
    const current = await session(req);
    if (!current) return res.redirect(303, `/sign-in?returnTo=${encodeURIComponent(`${baseURL}/account/export`)}`);
    const ctx = await auth.$context;
    const u = current.user as Record<string, unknown> & { id: string };
    const accounts = await auth.api.listUserAccounts({ headers: fromNodeHeaders(req.headers) });
    const consents = await ctx.adapter.findMany<ConsentRow>({ model: 'consent', where: [{ field: 'userId', value: u.id }] });
    const passkeys = await ctx.adapter.findMany<PasskeyRow>({ model: 'passkey', where: [{ field: 'userId', value: u.id }] });
    const sessions = await activeSessions(auth, u.id);
    const data = {
      exportedAt: new Date().toISOString(),
      note: 'Your account data held by the daysofme sign-in service. Each app keeps its own data.',
      profile: { id: u.id, name: u.name ?? null, email: u.email ?? null, image: u.image ?? null, role: u.role ?? 'user', plan: u.plan ?? 'free', timeZone: u.timeZone ?? null, locale: u.locale ?? null, createdAt: u.createdAt ?? null, consentVersion: u.consentVersion ?? null, sensitiveConsent: u.sensitiveConsent ?? null },
      // Donations and refunds from shared-billing (#1628); null when billing is off or does not answer.
      payments: paymentsReader ? ((await paymentsReader(u.id))?.map(({ id, createdAt, amount, status, refunded }) => ({ id, createdAt, amount, currency: 'KRW', status, refunded })) ?? null) : undefined,
      signInMethods: accounts.map((x) => ({ provider: x.providerId, linkedAt: x.createdAt })),
      passkeys: passkeys.map((k) => ({ name: k.name ?? null, createdAt: k.createdAt })),
      consents: consents.map((c) => ({ document: c.document, version: c.version, acceptedAt: c.acceptedAt, ip: c.ip ?? null, withdrawnAt: c.withdrawnAt ?? null })),
      sessions: sessions.map((s) => ({ device: describeDevice(s.userAgent), ip: s.ipAddress ?? null, signedInAt: s.createdAt, lastUsedAt: s.updatedAt })),
    };
    res.set('Content-Disposition', 'attachment; filename="daysofme-account-data.json"').type('json').send(JSON.stringify(data, null, 2));
  });

  // Records the consent. JSON { version, sensitive } accepts the terms and the privacy policy of the version the page showed;
  // `sensitive` is the separate choice for health and body data. A page older than the current version gets a 409, so nobody
  // accepts a text they have not seen (#154). JSON { withdraw: true } ends the sensitive-data consent and nothing else, from a
  // page of any version. Same Origin rule as the revoke route.
  app.post('/account/consent', express.json({ limit: '1kb' }), async (req, res) => {
    if (req.get('origin') !== new URL(baseURL).origin) return res.status(403).json({ message: 'This request did not come from the account page.' });
    const current = await session(req);
    if (!current) return res.status(401).json({ message: 'Sign in again to give your consent.' });
    const withdraw = req.body?.withdraw === true;
    if (!withdraw && typeof req.body?.sensitive !== 'boolean') return res.status(400).json({ message: 'Choose whether to allow sensitive data.' });
    if (!withdraw && req.body.version !== consentVersion) return res.status(409).json({ message: 'The terms have changed since this page was opened. Reload the page and read the current version first.' });
    const sensitive = !withdraw && req.body.sensitive === true;
    const user = current.user as { id: string; consentVersion?: string | null; sensitiveConsent?: string | null };
    const wait = consentLimit(user.id);
    if (wait) return void tooMany(req, res, wait);
    const ip = req.get('x-real-ip') ?? null;
    // One transaction: the records and the user's state that the gate reads change together or not at all.
    await (await auth.$context).adapter.transaction(async (db) => {
      const now = new Date();
      const accepted: ConsentRow['document'][] = [...(!withdraw && user.consentVersion !== consentVersion ? (['terms', 'privacy'] as const) : []), ...(sensitive && user.sensitiveConsent !== consentVersion ? (['sensitive'] as const) : [])];
      for (const document of accepted) await db.create({ model: 'consent', data: { userId: user.id, document, version: consentVersion, acceptedAt: now, ip } });
      if (!sensitive && user.sensitiveConsent) {
        const open = await db.findMany<ConsentRow>({ model: 'consent', where: [{ field: 'userId', value: user.id }, { field: 'document', value: 'sensitive' }, { field: 'withdrawnAt', value: null }] });
        for (const row of open) await db.update({ model: 'consent', where: [{ field: 'id', value: row.id }], update: { withdrawnAt: now } });
      }
      await db.update({ model: 'user', where: [{ field: 'id', value: user.id }], update: { ...(withdraw ? {} : { consentVersion }), sensitiveConsent: sensitive ? consentVersion : null, updatedAt: now } });
    });
    // A withdrawal with nothing to withdraw is no event.
    if (!withdraw || user.sensitiveConsent) securityEvent?.({ type: withdraw ? 'consent.withdrawn' : 'consent.accepted', userId: user.id, ip, userAgent: req.get('user-agent') ?? null, details: { version: withdraw ? user.sensitiveConsent : consentVersion, sensitive } });
    res.json({ status: true });
  });

  // Saves the profile form: JSON { name?, timeZone?, locale?, removeImage? }. Same Origin rule as the other account routes.
  app.post('/account/profile', express.json({ limit: '2kb' }), async (req, res) => {
    if (req.get('origin') !== new URL(baseURL).origin) return res.status(403).json({ message: 'This request did not come from the account page.' });
    const current = await session(req);
    if (!current) return res.status(401).json({ message: 'Sign in again to change your profile.' });
    const checked = checkProfile(req.body ?? {});
    if ('problem' in checked) return res.status(400).json({ message: checked.problem });
    await (await auth.$context).internalAdapter.updateUser(current.user.id, checked.update);
    if (checked.update.image === null) await avatars.remove(current.user.id);
    res.json({ status: true });
  });

  // Uploads the profile image (#1649): the raw PNG or JPEG as the body. It is checked by its first bytes and size, stored without its metadata,
  // and `image` becomes this service's /avatars URL with a version, so apps and browsers fetch the new file at once.
  app.post('/account/avatar', express.raw({ type: () => true, limit: MAX_AVATAR_BYTES }), async (req, res) => {
    if (req.get('origin') !== new URL(baseURL).origin) return res.status(403).json({ message: 'This request did not come from the account page.' });
    const current = await session(req);
    if (!current) return res.status(401).json({ message: 'Sign in again to change your profile.' });
    // express.raw gives a Buffer; anything else (no body) is an empty one. Copied so the checks never see a request-shaped value.
    const file = Buffer.isBuffer(req.body) ? Buffer.from(req.body) : Buffer.alloc(0);
    const checked = checkAvatar(file);
    if ('problem' in checked) return res.status(400).json({ message: checked.problem });
    // Camera metadata (position, time, device) is removed before the image becomes public (#163).
    const image = stripMetadata(checked.contentType, file);
    if (!image) return res.status(400).json({ message: 'That image file looks damaged.' });
    await avatars.put(current.user.id, checked.contentType, image);
    await (await auth.$context).internalAdapter.updateUser(current.user.id, { image: `${baseURL.replace(/\/+$/, '')}/avatars/${encodeURIComponent(current.user.id)}?v=${Date.now()}` });
    res.json({ status: true });
  });

  // The image itself, public like a provider's avatar URL: the user id is random and the file is a fixed, sniff-proof type.
  app.get('/avatars/:id', async (req, res) => {
    const found = /^[A-Za-z0-9_-]{1,64}$/.test(req.params.id) ? await avatars.get(req.params.id) : null;
    if (!found) return res.status(404).type('text/plain').send('Not found');
    res.set({ 'Content-Type': found.contentType, 'Content-Disposition': 'inline', 'Cache-Control': 'public, max-age=31536000, immutable', 'Cross-Origin-Resource-Policy': 'cross-origin' }).send(found.data);
  });

  app.get('/sign-out', (req, res) => {
    const returnTo = safeReturnTo(query(req.query.returnTo), rootDomain, account);
    res.type('html').send(signOutPage({ returnTo, appName: returnName(returnTo, baseURL) }));
  });

  // The pages' stylesheet and script. They change only with a deploy, so the browser may keep them but
  // checks the ETag each time (no-cache) instead of the no-store the pages get.
  const asset = (type: string, body: string) => (_req: express.Request, res: express.Response) => void res.set('Cache-Control', 'no-cache').type(type).send(body);
  app.get('/assets/pages.css', asset('css', STYLES));
  app.get('/assets/pages.js', asset('js', SCRIPT));
  app.get('/assets/forms.js', asset('js', FORM_SCRIPT));
  app.get('/assets/passkey.js', asset('js', PASSKEY_SCRIPT));
  app.get('/assets/webauthn.js', asset('js', WEBAUTHN_JS));

  // Public pages the Google consent screen asks for (#77): no session, no scripts.
  app.get('/about', (_req, res) => void res.type('html').send(aboutPage()));
  app.get('/terms', (_req, res) => void res.type('html').send(termsPage(legal, consentVersion, appsDelete)));
  app.get('/privacy', (_req, res) => void res.type('html').send(privacyPage(legal, consentVersion, appsDelete)));

  app.get('/', (_req, res) => res.redirect(303, '/account'));

  // Express's own 404 page sets `Content-Security-Policy: default-src 'none'`, replacing the policy above; the ZAP scan flags it (#104).
  app.use((_req, res) => void res.status(404).type('text/plain').send('Not found'));
  // Errors answer JSON with the normal headers too, not Express's HTML page (which also replaces the policy). A body over the upload limit is a 413.
  // Only a 500 is logged with its reason (#153); the answer never carries it.
  app.use((err: { status?: number; type?: string }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (err.type === 'entity.too.large') return void res.status(413).json({ message: 'The image is larger than 1 MB.' });
    const clientError = err.status && err.status >= 400 && err.status < 500 ? err.status : undefined;
    if (!clientError) console.error(requestErrorLine(err, res.locals.requestId));
    res.status(clientError ?? 500).json({ message: 'Something went wrong. Try again.' });
  });
  return app;
}
