// Suspend and restore a user (#106, ADR-0033). Only shared-security (the admin console) calls this, over the private
// Docker network with a service token. A suspension deletes every session of the user and refuses new sign-ins.
import { timingSafeEqual } from 'node:crypto';
import express from 'express';
import type { Auth } from './auth.js';
import type { EmitSecurityEvent } from './security-events.js';

export type SuspensionLog = (line: Record<string, unknown>) => void;

const consoleLog: SuspensionLog = (line) => console.log(JSON.stringify({ time: new Date().toISOString(), level: 'warn', ...line }));

const sameToken = (given: string, expected: string) => {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
};

type UserRow = { id: string; role?: string | null; suspendedAt?: Date | string | null };

/** True when the user has a suspension on record. */
export const isSuspended = (user: { suspendedAt?: Date | string | null } | null | undefined) => !!user?.suspendedAt;

/**
 * The internal API, mounted at /internal. It answers 404 when no token is configured, 404 for any request that came
 * through the public proxy (the proxy sets X-Real-IP; a container on the Docker network does not), and 401 for a wrong
 * token, so it does not exist for the internet even if the proxy forwarded the path.
 *
 *   POST /internal/users/:id/suspend   { "reason": "abuse" }   → { status: true }
 *   POST /internal/users/:id/restore                          → { status: true }
 */
export function internalRouter(auth: Auth, token: string | undefined, log: SuspensionLog = consoleLog, emit?: EmitSecurityEvent) {
  const router = express.Router();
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
