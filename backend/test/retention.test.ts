import assert from 'node:assert/strict';
import { test } from 'node:test';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { createApp } from '../src/app.js';
import { activeSessions, endpointPaths, type AuthConfig, createAuth, RATE_LIMIT } from '../src/auth.js';
import { pruneExpired, RATE_LIMIT_ROW_MS } from '../src/retention.js';
import { listen } from './listen.js';

const config: AuthConfig = {
  baseURL: 'http://localhost:3110',
  rootDomain: 'daysofme.com',
  secret: 'test-secret-that-is-long-enough-for-better-auth-0123456789',
  allowedEmails: ['owner@example.com'],
  github: { clientId: 'gh-id', clientSecret: 'gh-secret' },
  google: { clientId: 'go-id', clientSecret: 'go-secret' },
  production: false,
};
const MINUTE = 60_000;
const setup = () => {
  const db: Record<string, Record<string, unknown>[]> = { user: [], session: [], account: [], verification: [], passkey: [], rateLimit: [], consent: [] };
  return { db, auth: createAuth(config, memoryAdapter(db), async () => 0, () => {}) };
};
const sessionRow = (id: string, expiresAt: Date, updatedAt = new Date()) => ({ id, token: `t-${id}`, userId: 'u1', expiresAt, createdAt: updatedAt, updatedAt, ipAddress: '203.0.113.9', userAgent: 'x' });

test('the prune deletes expired sessions, expired verification rows and old rate-limit rows, and nothing else', async () => {
  const { db, auth } = setup();
  const now = new Date();
  const [past, future] = [new Date(now.getTime() - MINUTE), new Date(now.getTime() + MINUTE)];
  db.user!.push({ id: 'u1', email: 'owner@example.com' });
  db.session!.push(sessionRow('old', past), sessionRow('open', future));
  db.verification!.push({ id: 'v-old', identifier: 'a', value: 'a', expiresAt: past }, { id: 'v-open', identifier: 'b', value: 'b', expiresAt: future });
  db.rateLimit!.push({ id: 'r-old', key: 'a', count: 1, lastRequest: now.getTime() - RATE_LIMIT_ROW_MS - 1 }, { id: 'r-new', key: 'b', count: 9, lastRequest: now.getTime() - MINUTE });
  assert.deepEqual(await pruneExpired(auth, now), { sessions: 1, verifications: 1, rateLimits: 1 });
  const ids = (model: string) => db[model]!.map((r) => r.id);
  assert.deepEqual([ids('session'), ids('verification'), ids('rateLimit'), ids('user')], [['open'], ['v-open'], ['r-new'], ['u1']]);
  assert.deepEqual(await pruneExpired(auth, now), { sessions: 0, verifications: 0, rateLimits: 0 });
});

test('a rate-limit row is kept longer than every window, so the prune never resets a count in use', () => {
  const windows = [RATE_LIMIT.window, ...Object.values(RATE_LIMIT.rules).map((r) => r.window)];
  assert.ok(RATE_LIMIT_ROW_MS > Math.max(...windows) * 1000);
});

test('more than 100 expired sessions do not hide the active ones, which come last used first', async () => {
  const { db, auth } = setup();
  const now = Date.now();
  for (let i = 0; i < 120; i++) db.session!.push(sessionRow(`old${i}`, new Date(now - MINUTE)));
  db.session!.push(sessionRow('a', new Date(now + MINUTE), new Date(now - 2000)), sessionRow('b', new Date(now + MINUTE), new Date(now - 1000)));
  assert.deepEqual((await activeSessions(auth, 'u1')).map((s) => s.id), ['b', 'a']);
});

test('an unknown /api/auth path answers 404 and leaves no rate-limit row; a real one is counted', async () => {
  const { db, auth } = setup();
  const { server, base } = await listen(createApp(auth, { baseURL: config.baseURL, rootDomain: config.rootDomain, ping: async () => {} }));
  const get = async (path: string) => (await fetch(base + path, { headers: { 'x-real-ip': '203.0.113.9' }, redirect: 'manual' })).status;
  try {
    for (const path of ['/api/auth/random-x', '/api/auth/callback/random-x', '/api/auth/reset-password/random-x', '/api/auth/get-session/', '/api/auth/get%2Dsession', '/API/auth/get-session', '/api/auth//get-session', '/api/auth/', '/api/auth']) assert.equal(await get(path), 404, path);
    assert.equal(db.rateLimit!.length, 0);
    assert.equal(await get('/api/auth/get-session'), 200);
    assert.equal(await get('/api/auth/callback/github?state=x'), 302);
    assert.equal(db.rateLimit!.length, 2);
  } finally {
    server.close();
  }
});

test('every endpoint the pages and the apps use is a known path', () => {
  const known = endpointPaths(setup().auth);
  const used = ['/get-session', '/sign-in/social', '/callback/github', '/callback/google', '/sign-out', '/link-social', '/unlink-account', '/delete-user', '/revoke-other-sessions', '/error',
    '/passkey/generate-register-options', '/passkey/verify-registration', '/passkey/generate-authenticate-options', '/passkey/verify-authentication', '/passkey/delete-passkey'];
  for (const path of used) assert.ok(known(path), path);
});
