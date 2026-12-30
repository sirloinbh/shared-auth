// Deletes the rows Better Auth leaves behind (#155), so an IP address and a user agent do not outlive the privacy policy's
// "Sessions: up to 30 days". Better Auth 1.7.31 deletes an expired session only when that session's own cookie comes back,
// expired verification rows only while someone signs in, and old rateLimit rows only when an old row is used again.
import type { Auth } from './auth.js';

/** A rate-limit row counts for nothing once its window (a minute, RATE_LIMIT in auth.ts) has passed. An hour is well past every window. */
export const RATE_LIMIT_ROW_MS = 60 * 60 * 1000;

export type Pruned = { sessions: number; verifications: number; rateLimits: number };

/** Deletes expired session and verification rows and old rateLimit rows. Returns how many of each. */
export async function pruneExpired(auth: Auth, now = new Date()): Promise<Pruned> {
  const { adapter } = await auth.$context;
  const expired = [{ field: 'expiresAt', operator: 'lt', value: now }] as const;
  return {
    sessions: await adapter.deleteMany({ model: 'session', where: [...expired] }),
    verifications: await adapter.deleteMany({ model: 'verification', where: [...expired] }),
    rateLimits: await adapter.deleteMany({ model: 'rateLimit', where: [{ field: 'lastRequest', operator: 'lt', value: now.getTime() - RATE_LIMIT_ROW_MS }] }),
  };
}
