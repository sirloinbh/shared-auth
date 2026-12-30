import assert from 'node:assert/strict';
import test from 'node:test';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { createApp } from '../src/app.js';
import { type AuthConfig, createAuth } from '../src/auth.js';
import type { PlanReader } from '../src/plan-reader.js';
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

async function stack(planReader?: PlanReader) {
  const db: Record<string, unknown[]> = { user: [], session: [], account: [], verification: [], passkey: [], rateLimit: [], consent: [] };
  const auth = createAuth({ ...config, planReader }, memoryAdapter(db), async () => db.user!.length, () => {});
  const events: Array<{ type: string; userId?: string; details?: unknown }> = [];
  const emit = Object.assign((e: { type: string }) => void events.push(e), { hit: () => {} }) as never;
  const { server, base } = await listen(createApp(auth, { baseURL: BASE_URL, rootDomain: config.rootDomain, ping: async () => {}, internalToken: 'service-token', securityEvent: emit, planReader }));
  return { db, base, events, close: () => void server.close() };
}

const get = (base: string, path: string, { token = 'service-token', via = false }: { token?: string | null; via?: boolean } = {}) =>
  fetch(`${base}/internal/${path}`, { headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(via ? { 'x-real-ip': '198.51.100.1' } : {}) } });
const post = (base: string, path: string) => fetch(`${base}/internal/${path}`, { method: 'POST', headers: { authorization: 'Bearer service-token' } });

test('the admin routes search users, show one user\'s account data and sign them out everywhere', async () => {
  const { db, base, events, close } = await stack();
  try {
    const cookie = sessionCookie(await signInWithGitHub(base, { id: 7, email: 'guest@example.net' }, CLIENT));
    await signInWithGitHub(base, { id: 1, email: 'owner@example.com' }, { ...CLIENT, ip: '203.0.113.10' });
    const guest = db.user!.find((u) => (u as { role: string }).role === 'user') as { id: string };

    const all = (await (await get(base, 'users')).json()) as { users: Array<{ id: string; email: string; role: string; suspended: boolean; createdAt: string }> };
    assert.equal(all.users.length, 2);
    const found = (await (await get(base, 'users?q=GUEST@')).json()) as typeof all;
    assert.deepEqual(found.users.map((u) => u.email), ['guest@example.net']);
    assert.equal(found.users[0]!.suspended, false);
    assert.match(found.users[0]!.createdAt, /^\d{4}-\d\d-\d\dT/);
    assert.deepEqual(((await (await get(base, `users?q=${guest.id}`)).json()) as typeof all).users.map((u) => u.id), [guest.id]);
    assert.deepEqual(((await (await get(base, 'users?q=nobody')).json()) as typeof all).users, []);
    assert.equal(((await (await get(base, 'users?limit=1')).json()) as typeof all).users.length, 1);

    const detail = (await (await get(base, `users/${guest.id}`)).json()) as Record<string, unknown>;
    assert.equal(detail.email, 'guest@example.net');
    assert.equal(detail.role, 'user');
    assert.ok(!('plan' in detail) && !('plan' in found.users[0]!), 'without billing there is no plan to report');
    assert.equal(detail.suspended, null);
    assert.equal(detail.passkeys, 0);
    assert.deepEqual((detail.signInMethods as Array<{ provider: string }>).map((m) => m.provider), ['github']);
    assert.equal((detail.sessions as { active: number }).active, 1);
    assert.ok(!JSON.stringify(detail).includes('203.0.113.9'), 'no IP address');
    assert.ok(!JSON.stringify(detail).includes(cookie.split('=')[1]!.split('.')[0]!), 'no session token');
    assert.equal((await get(base, 'users/nobody')).status, 404);

    assert.deepEqual(await (await post(base, `users/${guest.id}/sessions/revoke`)).json(), { status: true, revoked: 1 });
    assert.equal(db.session!.filter((s) => (s as { userId: string }).userId === guest.id).length, 0);
    assert.equal(((await (await get(base, `users/${guest.id}`)).json()) as { sessions: { active: number; lastUsedAt: unknown } }).sessions.active, 0);
    assert.deepEqual(events.find((e) => e.type === 'account.sessions_revoked')?.userId, guest.id);
    assert.equal((await post(base, 'users/nobody/sessions/revoke')).status, 404);

    // A suspended user shows the reason.
    await fetch(`${base}/internal/users/${guest.id}/suspend`, { method: 'POST', headers: { authorization: 'Bearer service-token', 'content-type': 'application/json' }, body: JSON.stringify({ reason: 'abuse' }) });
    const suspended = (await (await get(base, `users/${guest.id}`)).json()) as { suspended: { at: string; reason: string } };
    assert.equal(suspended.suspended.reason, 'abuse');
    assert.equal(((await (await get(base, 'users?q=guest')).json()) as typeof all).users[0]!.suspended, true);
  } finally {
    close();
  }
});

test('the admin read routes need the token and never answer through the public proxy', async () => {
  const { base, close } = await stack();
  try {
    for (const path of ['users', 'users/x']) {
      assert.equal((await get(base, path, { token: null })).status, 401);
      assert.equal((await get(base, path, { token: 'wrong' })).status, 401);
      assert.equal((await get(base, path, { via: true })).status, 404);
    }
  } finally {
    close();
  }
});

test('the plan is the one the session shows, from shared-billing (#156)', async () => {
  const asked: string[] = [];
  let donor = '';
  const { db, base, close } = await stack(async (userId) => (asked.push(userId), userId === donor ? 'donor' : 'free'));
  try {
    const cookie = sessionCookie(await signInWithGitHub(base, { id: 7, email: 'guest@example.net' }, CLIENT));
    await signInWithGitHub(base, { id: 1, email: 'owner@example.com' }, { ...CLIENT, ip: '203.0.113.10' });
    donor = (db.user!.find((u) => (u as { role: string }).role === 'user') as { id: string }).id;
    const session = (await (await fetch(`${base}/api/auth/get-session`, { headers: { cookie, 'x-real-ip': '203.0.113.200' } })).json()) as { user: { plan: string } };
    assert.equal(session.user.plan, 'donor');

    assert.equal(((await (await get(base, `users/${donor}`)).json()) as { plan: string }).plan, session.user.plan);
    const { users } = (await (await get(base, 'users')).json()) as { users: Array<{ email: string; plan: string }> };
    assert.deepEqual(Object.fromEntries(users.map((u) => [u.email, u.plan])), { 'guest@example.net': 'donor', 'owner@example.com': 'free' });
    // Only the users of the returned page are looked up.
    asked.length = 0;
    await get(base, 'users?limit=1');
    assert.equal(asked.length, 1);
  } finally {
    close();
  }
});
