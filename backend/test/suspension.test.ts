import assert from 'node:assert/strict';
import test from 'node:test';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { createApp } from '../src/app.js';
import { type AuthConfig, createAuth } from '../src/auth.js';
import { BASE_URL, sessionCookie, signInWithGitHub } from './github.js';
import { listen } from './listen.js';

const config: AuthConfig = {
  baseURL: BASE_URL,
  rootDomain: 'daysofme.com',
  secret: 'test-secret-that-is-long-enough-for-better-auth-0123456789',
  allowedEmails: ['owner@example.com'],
  mode: 'open',
  github: { clientId: 'gh-id', clientSecret: 'gh-secret' },
  google: { clientId: 'go-id', clientSecret: 'go-secret' },
  production: false,
};
const CLIENT = { ip: '203.0.113.9', userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' };
const newDb = () => ({ user: [], session: [], account: [], verification: [], passkey: [], rateLimit: [], consent: [] }) as Record<string, unknown[]>;

async function stack(internalToken: string | undefined = 'service-token') {
  const db = newDb();
  const auth = createAuth(config, memoryAdapter(db), async () => db.user!.length, () => {});
  const { server, base } = await listen(createApp(auth, { baseURL: BASE_URL, rootDomain: config.rootDomain, ping: async () => {}, internalToken }));
  return { db, base, close: () => void server.close() };
}

const call = (base: string, path: string, { token = 'service-token', via = false, body = {} }: { token?: string | null; via?: boolean; body?: unknown } = {}) =>
  fetch(`${base}/internal/users/${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...(via ? { 'x-real-ip': '198.51.100.1' } : {}) }, body: JSON.stringify(body) });

test('a suspended user loses every session, cannot sign in until restored, and the owner cannot be suspended', async () => {
  const { db, base, close } = await stack();
  try {
    const cookie = sessionCookie(await signInWithGitHub(base, { id: 7, email: 'guest@example.net' }, CLIENT));
    const ownerCookie = sessionCookie(await signInWithGitHub(base, { id: 1, email: 'owner@example.com' }, { ...CLIENT, ip: '203.0.113.10' }));
    const [owner, guest] = [db.user!.find((u) => (u as { role: string }).role === 'owner') as { id: string }, db.user!.find((u) => (u as { role: string }).role === 'user') as { id: string }];
    const me = (c: string) => fetch(`${base}/api/auth/get-session`, { headers: { cookie: c, 'x-real-ip': '203.0.113.200' } });
    assert.equal((await me(cookie)).status, 200);

    assert.equal((await call(base, `${owner.id}/suspend`, { body: { reason: 'x' } })).status, 409);
    assert.equal((await me(ownerCookie)).status, 200);

    assert.equal((await call(base, `${guest.id}/suspend`, { body: { reason: 'abuse' } })).status, 200);
    assert.deepEqual(await (await me(cookie)).json(), null, 'the session is gone');
    assert.equal(db.session!.filter((s) => (s as { userId: string }).userId === guest.id).length, 0);
    assert.equal((guest as { suspendedReason?: string }).suspendedReason, 'abuse');

    // A new sign-in is refused with the suspended reason on the sign-in page link.
    const again = await signInWithGitHub(base, { id: 7, email: 'guest@example.net' }, CLIENT);
    assert.match(again.headers.get('location') ?? '', /error=suspended/);
    const page = await (await fetch(`${base}/sign-in?error=suspended`)).text();
    assert.match(page, /This account is suspended/);

    assert.equal((await call(base, `${guest.id}/restore`)).status, 200);
    assert.ok(sessionCookie(await signInWithGitHub(base, { id: 7, email: 'guest@example.net' }, CLIENT)));
  } finally {
    close();
  }
});

test('the internal API needs the token, never answers through the public proxy, and is off without a token', async () => {
  const { base, close } = await stack();
  const off = await stack(undefined);
  try {
    assert.equal((await call(base, 'nobody/suspend', { token: null })).status, 401);
    assert.equal((await call(base, 'nobody/suspend', { token: 'wrong-token' })).status, 401);
    assert.equal((await call(base, 'nobody/suspend', { via: true })).status, 404, 'a request that came through nginx');
    assert.equal((await call(base, 'nobody/suspend')).status, 404, 'no such user');
    assert.equal((await call(off.base, 'nobody/suspend')).status, 404);
  } finally {
    close();
    off.close();
  }
});
