import assert from 'node:assert/strict';
import test from 'node:test';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { noReceiversWarning, notifyUserDeleted } from '../src/app-events.js';
import { createApp } from '../src/app.js';
import { type AuthConfig, authOptions, createAuth, listAllUsers, revokeRemovedUsers, syncRoles } from '../src/auth.js';
import { newUserProblem, parseAuthMode, roleFor } from '../src/rules.js';
import { BASE_URL, sessionCookie, signInWithGitHub } from './github.js';
import { listen } from './listen.js';

const config: AuthConfig = {
  baseURL: BASE_URL,
  rootDomain: 'daysofme.com',
  secret: 'test-secret-that-is-long-enough-for-better-auth-0123456789',
  allowedEmails: ['owner@example.com'],
  github: { clientId: 'gh-id', clientSecret: 'gh-secret' },
  google: { clientId: 'go-id', clientSecret: 'go-secret' },
  production: false,
};

const CLIENT = { ip: '203.0.113.9', userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' };

const newDb = () => ({ user: [], session: [], account: [], verification: [], passkey: [], rateLimit: [] }) as Record<string, unknown[]>;
const roleOf = (user: unknown) => (user as { role?: string }).role;

test('AUTH_MODE is owner-only unless it says open, and a typo is an error', () => {
  assert.equal(parseAuthMode(undefined), 'owner-only');
  assert.equal(parseAuthMode(''), 'owner-only');
  assert.equal(parseAuthMode('Open '), 'open');
  assert.throws(() => parseAuthMode('opne'), /AUTH_MODE/);
});

test('the owner role is for ALLOWED_EMAILS, everyone else is a user', () => {
  assert.equal(roleFor('Owner@Example.com', ['owner@example.com']), 'owner');
  assert.equal(roleFor('guest@example.net', ['owner@example.com']), 'user');
  assert.equal(roleFor(null, ['owner@example.com']), 'user');
  assert.equal(newUserProblem('guest@example.net', ['owner@example.com'], 5, 'open'), null);
  assert.equal(newUserProblem('guest@example.net', ['owner@example.com'], 0, 'owner-only')?.reason, 'not_allowed');
});

test('a second account signs up in open mode and is refused in owner-only mode', async () => {
  const open = createAuth({ ...config, mode: 'open' }, memoryAdapter(newDb()), async () => 0, () => {});
  const o = (await open.$context).internalAdapter;
  const owner = await o.createUser({ email: 'owner@example.com', name: 'Owner', emailVerified: true });
  const guest = await o.createUser({ email: 'guest@example.net', name: 'Guest', emailVerified: true });
  assert.equal(roleOf(owner), 'owner');
  assert.equal(roleOf(guest), 'user');
  // A session for the guest is allowed too, although the email is not in ALLOWED_EMAILS.
  assert.ok(await o.createSession(guest.id));

  const db = newDb();
  const closed = createAuth(config, memoryAdapter(db), async () => db.user!.length, () => {});
  const c = (await closed.$context).internalAdapter;
  await c.createUser({ email: 'owner@example.com', name: 'Owner', emailVerified: true });
  await assert.rejects(c.createUser({ email: 'guest@example.net', name: 'Guest', emailVerified: true }), { body: { code: 'not_allowed', message: 'This account is not allowed to sign in.' } });
  assert.equal(db.user!.length, 1);
  assert.equal(roleOf(db.user![0]), 'owner');
});

test('the role reaches the session and cannot be set by a request', async () => {
  const db = newDb();
  const auth = createAuth({ ...config, mode: 'open' }, memoryAdapter(db), async () => db.user!.length, () => {});
  const { server, base } = await listen(createApp(auth, { baseURL: BASE_URL, rootDomain: config.rootDomain, ping: async () => {} }));
  try {
    const cookie = sessionCookie(await signInWithGitHub(base, { id: 7, email: 'guest@example.net' }, CLIENT));
    const get = async () => (await (await fetch(`${base}/api/auth/get-session`, { headers: { cookie, 'x-real-ip': '203.0.113.200' } })).json()) as { user: { id: string; role: string } };
    assert.equal((await get()).user.role, 'user');
    const before = await get();
    assert.equal((before.user as { plan?: string }).plan, 'free');
    assert.equal((before.user as { consentVersion?: string | null }).consentVersion ?? null, null);
    // The profile route is the one way to change the user; update-user is disabled (#139, below).
    const saved = await fetch(`${base}/account/profile`, { method: 'POST', headers: { 'content-type': 'application/json', origin: BASE_URL, cookie }, body: JSON.stringify({ name: 'New name', role: 'owner', plan: 'pro', consentVersion: '2026-01', sensitiveConsent: '2026-01', suspendedAt: null, emailVerified: false }) });
    assert.equal(saved.status, 200);
    const { name, updatedAt: _new, ...after } = (await get()).user as Record<string, unknown>;
    const { name: _name, updatedAt: _old, ...unchanged } = before.user as Record<string, unknown>;
    assert.equal(name, 'New name');
    assert.deepEqual(after, unchanged);
  } finally {
    server.close();
  }
});

test('Better Auth takes none of the server-set user fields from a request (#164)', async () => {
  const fields = authOptions(config, memoryAdapter(newDb()), async () => 0, async () => null).user!.additionalFields!;
  for (const name of ['role', 'plan', 'consentVersion', 'sensitiveConsent', 'suspendedAt', 'suspendedReason', 'timeZone', 'locale']) assert.equal(fields[name]?.input, false, name);
  assert.deepEqual(Object.entries(fields).filter(([, f]) => f.input !== false), [], 'a new field is server-set too unless this test says otherwise');
});

test('on start, users without a role get one from ALLOWED_EMAILS', async () => {
  const db = newDb();
  const auth = createAuth({ ...config, mode: 'open' }, memoryAdapter(db), async () => 0, () => {});
  const now = new Date();
  db.user!.push(
    { id: 'u1', email: 'owner@example.com', name: 'Owner', emailVerified: true, createdAt: now, updatedAt: now },
    { id: 'u2', email: 'guest@example.net', name: 'Guest', emailVerified: true, createdAt: now, updatedAt: now, role: 'owner' },
  );
  assert.equal(await syncRoles(auth, config.allowedEmails), 2);
  assert.deepEqual(db.user!.map(roleOf), ['owner', 'user']);
  assert.equal(await syncRoles(auth, config.allowedEmails), 0);
});

test('on start, roles and sessions are handled for every user, not the first 100', async () => {
  const db = newDb();
  const auth = createAuth({ ...config, mode: 'open' }, memoryAdapter(db), async () => 0, () => {});
  const base = Date.now();
  for (let i = 0; i < 130; i += 1) {
    const at = new Date(base + i);
    db.user!.push({ id: `u${i}`, email: `user${i}@example.net`, name: `User ${i}`, emailVerified: true, createdAt: at, updatedAt: at, role: 'owner' });
    db.session!.push({ id: `s${i}`, userId: `u${i}`, token: `t${i}`, expiresAt: new Date(base + 1e9), createdAt: at, updatedAt: at });
  }
  assert.equal((await listAllUsers(auth)).length, 130);
  assert.equal(await syncRoles(auth, config.allowedEmails), 130);
  assert.ok(db.user!.every((u) => roleOf(u) === 'user'));
  assert.equal(await revokeRemovedUsers(auth, config.allowedEmails), 130);
  assert.equal(db.session!.length, 0);
});

/** An app stand-in that records what shared-auth posts to it. */
async function fakeApp(status = 204) {
  const received: { auth: string | undefined; body: { event: string; userId: string } }[] = [];
  const { server, base } = await listen((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      received.push({ auth: req.headers.authorization, body: JSON.parse(raw) });
      res.statusCode = status;
      res.end();
    });
  });
  return { received, url: `${base}/internal/events`, close: () => void server.close() };
}

test('deleting an account removes the user and tells every app', async () => {
  const appA = await fakeApp();
  const appB = await fakeApp(500);
  const db = newDb();
  const auth = createAuth({ ...config, mode: 'open', appEventUrls: [appA.url, appB.url], appEventSecret: 'event-secret' }, memoryAdapter(db), async () => db.user!.length, () => {});
  const { server, base } = await listen(createApp(auth, { baseURL: BASE_URL, rootDomain: config.rootDomain, ping: async () => {} }));
  try {
    const cookie = sessionCookie(await signInWithGitHub(base, { id: 7, email: 'guest@example.net' }, CLIENT));
    const userId = ((await (await fetch(`${base}/api/auth/get-session`, { headers: { cookie, 'x-real-ip': '203.0.113.200' } })).json()) as { user: { id: string } }).user.id;
    const r = await fetch(`${base}/api/auth/delete-user`, { method: 'POST', headers: { 'content-type': 'application/json', origin: BASE_URL, cookie }, body: '{}' });
    assert.equal(r.status, 200);
    assert.equal(db.user!.length, 0);
    assert.equal(db.session!.length, 0);
    assert.equal(appA.received.length, 1);
    assert.equal(appA.received[0]!.auth, 'Bearer event-secret');
    assert.deepEqual(appA.received[0]!.body.event, 'user.deleted');
    assert.equal(appA.received[0]!.body.userId, userId);
    // A failing app is still told once and does not undo the deletion.
    assert.equal(appB.received.length, 1);
  } finally {
    server.close();
    appA.close();
    appB.close();
  }
});

test('a deletion that no app is told about is logged as a warning, and so is a start in open mode (#151)', async (t) => {
  const db = newDb();
  const auth = createAuth({ ...config, mode: 'open' }, memoryAdapter(db), async () => db.user!.length, () => {});
  const { server, base } = await listen(createApp(auth, { baseURL: BASE_URL, rootDomain: config.rootDomain, ping: async () => {} }));
  const log = t.mock.method(console, 'log', () => {});
  try {
    const cookie = sessionCookie(await signInWithGitHub(base, { id: 7, email: 'guest@example.net' }, CLIENT));
    assert.equal((await fetch(`${base}/api/auth/delete-user`, { method: 'POST', headers: { 'content-type': 'application/json', origin: BASE_URL, cookie }, body: '{}' })).status, 200);
    const line = log.mock.calls.map((c) => String(c.arguments[0])).find((l) => l.includes('user_deleted'));
    const { level, apps } = JSON.parse(line!) as { level: string; apps: number };
    assert.deepEqual([level, apps], ['warn', 0]);
  } finally {
    server.close();
  }
  assert.match(noReceiversWarning('open', []) ?? '', /APP_EVENT_URLS is empty/);
  assert.equal(noReceiversWarning('open', ['http://study-log:3000/internal/events']), null);
  assert.equal(noReceiversWarning('owner-only', []), null);
});

test('a session older than a day cannot delete the account, and the page offers a new sign-in', async () => {
  const db = newDb();
  const auth = createAuth({ ...config, mode: 'open' }, memoryAdapter(db), async () => db.user!.length, () => {});
  const { server, base } = await listen(createApp(auth, { baseURL: BASE_URL, rootDomain: config.rootDomain, ping: async () => {} }));
  try {
    const cookie = sessionCookie(await signInWithGitHub(base, { id: 9, email: 'guest9@example.net' }, CLIENT));
    (db.session as { createdAt: Date }[])[0]!.createdAt = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
    const r = await fetch(`${base}/api/auth/delete-user`, { method: 'POST', headers: { 'content-type': 'application/json', origin: BASE_URL, cookie }, body: '{}' });
    assert.equal(r.status, 400);
    assert.equal(db.user!.length, 1);
    const page = await (await fetch(`${base}/account`, { headers: { cookie } })).text();
    assert.doesNotMatch(page, /api\/auth\/delete-user/);
    assert.match(page, />Sign in again to delete your account<\/button>/);
  } finally {
    server.close();
  }
});

test('the owner account cannot be deleted', async () => {
  const db = newDb();
  const auth = createAuth({ ...config, mode: 'open' }, memoryAdapter(db), async () => db.user!.length, () => {});
  const { server, base } = await listen(createApp(auth, { baseURL: BASE_URL, rootDomain: config.rootDomain, ping: async () => {} }));
  try {
    const cookie = sessionCookie(await signInWithGitHub(base, { id: 1, email: 'owner@example.com' }, CLIENT));
    const r = await fetch(`${base}/api/auth/delete-user`, { method: 'POST', headers: { 'content-type': 'application/json', origin: BASE_URL, cookie }, body: '{}' });
    assert.ok(r.status >= 400);
    assert.equal(db.user!.length, 1);
  } finally {
    server.close();
  }
});

test('notifyUserDeleted reports failures by host without the secret', async () => {
  const failures = await notifyUserDeleted({ urls: ['http://127.0.0.1:1/x', 'not a url'], secret: 'sssh' }, 'u1', async () => Promise.reject(new TypeError('boom')));
  assert.deepEqual(failures.map((f) => f.reason), ['TypeError', 'TypeError']);
  assert.ok(!JSON.stringify(failures).includes('sssh'));
  assert.deepEqual(await notifyUserDeleted({ urls: [], secret: '' }, 'u1'), []);
});

test('Better Auth\'s update-user is disabled, so name and image cannot skip the profile checks (#139)', async () => {
  const db = newDb();
  const auth = createAuth({ ...config, mode: 'open' }, memoryAdapter(db), async () => db.user!.length, () => {});
  const { server, base } = await listen(createApp(auth, { baseURL: BASE_URL, rootDomain: config.rootDomain, ping: async () => {} }));
  try {
    const cookie = sessionCookie(await signInWithGitHub(base, { id: 8, email: 'guest8@example.net' }, CLIENT));
    const get = async () => (await (await fetch(`${base}/api/auth/get-session`, { headers: { cookie, 'x-real-ip': '203.0.113.200' } })).json()) as { user: { name: string; image?: string | null } };
    const before = (await get()).user;
    const res = await fetch(`${base}/api/auth/update-user`, { method: 'POST', headers: { 'content-type': 'application/json', origin: BASE_URL, cookie }, body: JSON.stringify({ name: 'x'.repeat(61), image: 'https://evil.example/x.png' }) });
    assert.equal(res.status, 404);
    const after = (await get()).user;
    assert.deepEqual([after.name, after.image ?? null], [before.name, before.image ?? null]);
  } finally {
    server.close();
  }
});
