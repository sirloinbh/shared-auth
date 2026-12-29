// Suspend and restore a user (#106, ADR-0033). Only shared-security (the admin console) calls this, over the private
// Docker network with a service token. A suspension deletes every session of the user and refuses new sign-ins.
import { timingSafeEqual } from 'node:crypto';
import express from 'express';
import type { Auth } from './auth.js';
import type { ConsentRow } from './consent.js';
import type { PlanReader } from './plan-reader.js';
import type { EmitSecurityEvent } from './security-events.js';

export type SuspensionLog = (line: Record<string, unknown>) => void;

const consoleLog: SuspensionLog = (line) => console.log(JSON.stringify({ time: new Date().toISOString(), level: 'warn', ...line }));

const sameToken = (given: string, expected: string) => {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
};

type UserRow = {
  id: string;
  email?: string | null;
  name?: string | null;
  image?: string | null;
  role?: string | null;
  timeZone?: string | null;
  locale?: string | null;
  createdAt?: Date | string | null;
  suspendedAt?: Date | string | null;
  suspendedReason?: string | null;
};

const iso = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString() : null);

/** True when the user has a suspension on record. */
export const isSuspended = (user: { suspendedAt?: Date | string | null } | null | undefined) => !!user?.suspendedAt;

/**
 * The internal API, mounted at /internal. It answers 404 when no token is configured, 404 for any request that came
 * through the public proxy (the proxy sets X-Real-IP; a container on the Docker network does not), and 401 for a wrong
 * token, so it does not exist for the internet even if the proxy forwarded the path.
 *
 *   POST /internal/users/:id/suspend   { "reason": "abuse" }   → { status: true }
 *   POST /internal/users/:id/restore                          → { status: true }
 *   GET  /internal/users?q=&limit=                            → { users: [{ id, email, name, role, plan, suspended, createdAt }] }   (#1661)
 *   GET  /internal/users/:id                                  → the account data of one user, never app content
 *   POST /internal/users/:id/sessions/revoke                  → { status: true, revoked: <count> }
 *
 * `plan` is shared-billing's answer, as in the session (#156), and is left out while billing is not configured: nothing
 * writes the plan of the user row.
 */
export function internalRouter(auth: Auth, token: string | undefined, log: SuspensionLog = consoleLog, emit?: EmitSecurityEvent, planReader?: PlanReader) {
  const router = express.Router();
  const planOf = async (userId: string) => (planReader ? { plan: await planReader(userId) } : {});
  router.use((req, res, next) => {
    if (!token || req.get('x-real-ip')) return void res.status(404).json({ message: 'Not found' });
    const given = /^Bearer (.+)$/.exec(req.get('authorization') ?? '')?.[1];
    if (!given || !sameToken(given, token)) return void res.status(401).json({ message: 'Unauthorized' });
    next();
  });

  const find = async (id: string | undefined) => {
    const ctx = await auth.$context;
    return { ctx, user: id ? ((await ctx.internalAdapter.findUserById(id)) as UserRow | null) : null };
  };

  // Search by email (contains, case-insensitive) or exact id; an empty q lists the newest users (#1661).
  router.get('/users', async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 200) : '';
    const asked = Number(req.query.limit);
    const limit = Number.isInteger(asked) && asked >= 1 ? Math.min(asked, 50) : 20;
    const { ctx } = await find(undefined);
    const sortBy = { field: 'createdAt', direction: 'desc' } as const;
    const found = new Map<string, UserRow>();
    if (!q) for (const u of await ctx.adapter.findMany<UserRow>({ model: 'user', limit, sortBy })) found.set(u.id, u);
    else {
      const byId = await ctx.internalAdapter.findUserById(q).catch(() => null);
      if (byId) found.set((byId as UserRow).id, byId as UserRow);
      for (const u of await ctx.adapter.findMany<UserRow>({ model: 'user', where: [{ field: 'email', value: q.toLowerCase(), operator: 'contains' }], limit, sortBy })) found.set(u.id, u);
    }
    const users = await Promise.all([...found.values()].slice(0, limit).map(async (u) => ({ id: u.id, email: u.email ?? null, name: u.name ?? null, role: u.role ?? 'user', ...(await planOf(u.id)), suspended: isSuspended(u), createdAt: iso(u.createdAt) })));
    res.json({ users });
  });

  router.get('/users/:id', async (req, res) => {
    const { ctx, user } = await find(req.params.id);
    if (!user) return void res.status(404).json({ message: 'No such user' });
    const accounts = await ctx.adapter.findMany<{ providerId: string; createdAt?: Date | string | null }>({ model: 'account', where: [{ field: 'userId', value: user.id }] });
    const passkeys = await ctx.adapter.findMany<{ id: string }>({ model: 'passkey', where: [{ field: 'userId', value: user.id }] });
    const consents = await ctx.adapter.findMany<ConsentRow>({ model: 'consent', where: [{ field: 'userId', value: user.id }] });
    const now = new Date();
    const sessions = (await ctx.internalAdapter.listSessions(user.id)).filter((s) => s.expiresAt > now);
    const lastUsed = sessions.reduce<Date | null>((latest, s) => (!latest || s.updatedAt > latest ? s.updatedAt : latest), null);
    res.json({
      id: user.id,
      email: user.email ?? null,
      name: user.name ?? null,
      image: user.image ?? null,
      role: user.role ?? 'user',
      ...(await planOf(user.id)),
      timeZone: user.timeZone ?? null,
      locale: user.locale ?? null,
      createdAt: iso(user.createdAt),
      suspended: isSuspended(user) ? { at: iso(user.suspendedAt), reason: user.suspendedReason ?? '' } : null,
      signInMethods: accounts.map((a) => ({ provider: a.providerId, linkedAt: iso(a.createdAt) })),
      passkeys: passkeys.length,
      consents: consents.map((c) => ({ document: c.document, version: c.version, acceptedAt: iso(c.acceptedAt), withdrawnAt: iso(c.withdrawnAt) })),
      sessions: { active: sessions.length, lastUsedAt: iso(lastUsed) },
    });
  });

  router.post('/users/:id/sessions/revoke', async (req, res) => {
    const { ctx, user } = await find(req.params.id);
    if (!user) return void res.status(404).json({ message: 'No such user' });
    const now = new Date();
    const revoked = (await ctx.internalAdapter.listSessions(user.id)).filter((s) => s.expiresAt > now).length;
    await ctx.internalAdapter.deleteUserSessions(user.id);
    log({ event: 'account_sessions_revoked', userId: user.id, revoked });
    emit?.({ type: 'account.sessions_revoked', userId: user.id, details: { revoked } });
    res.json({ status: true, revoked });
  });

  router.post('/users/:id/suspend', express.json({ limit: '2kb' }), async (req, res) => {
    const { ctx, user } = await find(req.params.id);
    if (!user) return void res.status(404).json({ message: 'No such user' });
    if (user.role === 'owner') return void res.status(409).json({ message: 'The owner cannot be suspended' });
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.slice(0, 200) : '';
    await ctx.internalAdapter.updateUser(user.id, { suspendedAt: new Date(), suspendedReason: reason });
    await ctx.internalAdapter.deleteUserSessions(user.id);
    log({ event: 'account_suspended', userId: user.id, reason });
    emit?.({ type: 'account.suspended', userId: user.id, details: { reason } });
    res.json({ status: true });
  });

  router.post('/users/:id/restore', async (req, res) => {
    const { ctx, user } = await find(req.params.id);
    if (!user) return void res.status(404).json({ message: 'No such user' });
    await ctx.internalAdapter.updateUser(user.id, { suspendedAt: null, suspendedReason: null });
    log({ event: 'account_restored', userId: user.id });
    emit?.({ type: 'account.restored', userId: user.id });
    res.json({ status: true });
  });

  return router;
}
