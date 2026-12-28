import assert from 'node:assert/strict';
import test from 'node:test';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { createApp } from '../src/app.js';
import { type AuthConfig, createAuth, RATE_LIMIT } from '../src/auth.js';
import { CONSENT_VERSION, gateProblem } from '../src/consent.js';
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

test('the gate: the owner is exempt, a user needs the current version, sensitive apps need the separate consent', () => {
  const v = '2026-12-15';
  assert.equal(gateProblem({ role: 'owner' }, { sensitive: true }, v), null);
  assert.equal(gateProblem({ role: 'user' }, { sensitive: false }, v), 'consent_required');
  assert.equal(gateProblem({ role: 'user', consentVersion: '2026-01-01' }, { sensitive: false }, v), 'consent_required');
  assert.equal(gateProblem({ role: 'user', consentVersion: v }, { sensitive: false }, v), null);
  assert.equal(gateProblem({ role: 'user', consentVersion: v }, { sensitive: true }, v), 'sensitive_consent_required');
  assert.equal(gateProblem({ role: 'user', consentVersion: v, sensitiveConsent: v }, { sensitive: true }, v), null);
  assert.equal(gateProblem({ role: 'user', consentVersion: v, sensitiveConsent: '2026-01-01' }, { sensitive: true }, v), 'sensitive_consent_required');
});

test('a new user cannot pass an app check before consenting; raising the version asks again; withdrawal is recorded', async () => {
  const db: Record<string, unknown[]> = { user: [], session: [], account: [], verification: [], passkey: [], rateLimit: [], consent: [] };
  const auth = createAuth(config, memoryAdapter(db), async () => db.user!.length, () => {});
  const serve = (consentVersion?: string) => listen(createApp(auth, { baseURL: BASE_URL, rootDomain: config.rootDomain, ping: async () => {}, ...(consentVersion ? { consentVersion } : {}) }));
  const first = await serve();
  const next = await serve('2027-01-01');
  try {
    const cookie = sessionCookie(await signInWithGitHub(first.base, { id: 7, email: 'guest@example.net' }, CLIENT));
    const owner = sessionCookie(await signInWithGitHub(first.base, { id: 1, email: 'owner@example.com' }, { ...CLIENT, ip: '203.0.113.10' }));
    const check = (base: string, c: string, app = 'study-log') => fetch(`${base}/api/auth/get-session`, { headers: { cookie: c, 'x-sirloinbh-app': app } });
    const post = (base: string, body: unknown, c = cookie, origin: string | null = BASE_URL) => fetch(`${base}/account/consent`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: c, ...(origin ? { origin } : {}), 'x-real-ip': '198.51.100.5' }, body: JSON.stringify(body) });

    let refused = await check(first.base, cookie);
    assert.equal(refused.status, 403);
    assert.deepEqual(await refused.json(), { error: 'consent_required' });
    assert.equal((await check(first.base, owner)).status, 200, 'the owner is exempt');
    // A browser's request (through the proxy) is not gated; a check from the private network without a name is.
    assert.equal((await fetch(`${first.base}/api/auth/get-session`, { headers: { cookie, 'x-real-ip': '198.51.100.6' } })).status, 200);
    const unnamed = await fetch(`${first.base}/api/auth/get-session`, { headers: { cookie } });
    assert.equal(unnamed.status, 403);
    assert.deepEqual(await unnamed.json(), { error: 'consent_required' });
    assert.equal((await fetch(`${first.base}/api/auth/get-session`, { headers: { cookie: owner } })).status, 200);
    // Without a session there is nothing to gate.
    assert.equal((await fetch(`${first.base}/api/auth/get-session`)).status, 200);

    // The sign-in page sends a signed-in user without consent to the consent page.
    const signIn = await fetch(`${first.base}/sign-in?returnTo=${encodeURIComponent('https://study-log.daysofme.com/')}`, { headers: { cookie }, redirect: 'manual' });
    assert.match(signIn.headers.get('location') ?? '', /^\/consent\?returnTo=/);
    const page = await (await fetch(`${first.base}/consent?returnTo=${encodeURIComponent('https://study-log.daysofme.com/')}`, { headers: { cookie } })).text();
    assert.match(page, /Agree and continue/);
    assert.match(page, new RegExp(`version ${CONSENT_VERSION}`));

    // Guards of the consent route.
    assert.equal((await post(first.base, { sensitive: false }, cookie, null)).status, 403);
    assert.equal((await post(first.base, { sensitive: false }, '')).status, 401);
    assert.equal((await post(first.base, { sensitive: 'yes' })).status, 400);

    assert.equal((await post(first.base, { sensitive: false })).status, 200);
    assert.equal((await check(first.base, cookie)).status, 200);
    let rows = db.consent as { document: string; version: string; ip: string; withdrawnAt?: Date }[];
    assert.deepEqual(rows.map((r) => r.document), ['terms', 'privacy']);
    assert.deepEqual([rows[0]!.version, rows[0]!.ip], [CONSENT_VERSION, '198.51.100.5']);
    // The same button twice does not write the terms again.
    assert.equal((await post(first.base, { sensitive: false })).status, 200);
    assert.equal(rows.length, 2);

    // A sensitive app is still closed until the separate consent is given, and withdrawing closes it again.
    assert.equal((await check(first.base, cookie, 'health-log')).status, 403);
    assert.equal((await post(first.base, { sensitive: true })).status, 200);
    assert.equal(rows.length, 3);
    assert.equal((await post(first.base, { sensitive: false })).status, 200);
    rows = db.consent as typeof rows;
    assert.ok(rows.find((r) => r.document === 'sensitive')!.withdrawnAt, 'the withdrawal is recorded');
    assert.equal((await check(first.base, cookie)).status, 200);

    // A newer policy version asks everyone again.
    refused = await check(next.base, cookie);
    assert.deepEqual(await refused.json(), { error: 'consent_required' });
    assert.equal((await post(next.base, { sensitive: false })).status, 200);
    assert.equal((await check(next.base, cookie)).status, 200);
    assert.deepEqual((db.consent as { document: string; version: string }[]).slice(-2).map((r) => [r.document, r.version]), [['terms', '2027-01-01'], ['privacy', '2027-01-01']]);
  } finally {
    first.server.close();
    next.server.close();
  }
});

test('a first sign-in comes back through /sign-in, which sends the new user to the consent page', async () => {
  const db: Record<string, unknown[]> = { user: [], session: [], account: [], verification: [], passkey: [], rateLimit: [], consent: [] };
  const auth = createAuth(config, memoryAdapter(db), async () => db.user!.length, () => {});
  const { server, base } = await listen(createApp(auth, { baseURL: BASE_URL, rootDomain: config.rootDomain, ping: async () => {} }));
  try {
    const app = 'https://study-log.daysofme.com/notes?q=it\'s(1)!';
    const page = await (await fetch(`${base}/sign-in?returnTo=${encodeURIComponent(app)}`)).text();
    const body = JSON.parse(page.match(/data-body="([^"]+)"/)![1]!.replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))) as { callbackURL: string };
    assert.ok(body.callbackURL.startsWith(`${BASE_URL}/sign-in?returnTo=`));
    assert.match(page, /data-passkey="sign-in" data-done="[^"]*\/sign-in\?returnTo=/);

    const callback = await signInWithGitHub(base, { id: 21, email: 'new@example.net' }, { ...CLIENT, ip: '203.0.113.130' }, body.callbackURL);
    assert.equal(callback.headers.get('location'), body.callbackURL);
    const next = await fetch(`${base}${new URL(body.callbackURL).pathname}${new URL(body.callbackURL).search}`, { headers: { cookie: sessionCookie(callback) }, redirect: 'manual' });
    assert.match(next.headers.get('location') ?? '', /^\/consent\?returnTo=/);

    // The owner goes straight on to the app.
    const owner = await signInWithGitHub(base, { id: 1, email: 'owner@example.com' }, { ...CLIENT, ip: '203.0.113.131' }, body.callbackURL);
    const on = await fetch(`${base}${new URL(body.callbackURL).pathname}${new URL(body.callbackURL).search}`, { headers: { cookie: sessionCookie(owner) }, redirect: 'manual' });
    assert.equal(on.status, 303);
    assert.equal(on.headers.get('location'), new URL(app).toString());
  } finally {
    server.close();
  }
});

test('a public request that names an app is rate limited like any other', async () => {
  const db: Record<string, unknown[]> = { user: [], session: [], account: [], verification: [], passkey: [], rateLimit: [], consent: [] };
  const auth = createAuth(config, memoryAdapter(db), async () => db.user!.length, () => {});
  const { server, base } = await listen(createApp(auth, { baseURL: BASE_URL, rootDomain: config.rootDomain, ping: async () => {} }));
  try {
    const cookie = sessionCookie(await signInWithGitHub(base, { id: 22, email: 'guest22@example.net' }, { ...CLIENT, ip: '203.0.113.132' }));
    const check = () => fetch(`${base}/api/auth/get-session`, { headers: { cookie, 'x-sirloinbh-app': 'study-log', 'x-real-ip': '203.0.113.133' } }).then((r) => r.status);
    for (let i = 0; i < RATE_LIMIT.max; i++) assert.equal(await check(), 200, `request ${i + 1}`);
    assert.equal(await check(), 429);
  } finally {
    server.close();
  }
});
