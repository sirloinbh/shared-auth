import assert from 'node:assert/strict';
import test from 'node:test';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { createApp } from '../src/app.js';
import { APPS } from '../src/apps.generated.js';
import { type AuthConfig, createAuth, RATE_LIMIT } from '../src/auth.js';
import { CONSENT_VERSION, gateProblem } from '../src/consent.js';
import { accountPage } from '../src/pages.js';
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
    assert.equal((await post(first.base, { version: CONSENT_VERSION, sensitive: false }, cookie, null)).status, 403);
    assert.equal((await post(first.base, { version: CONSENT_VERSION, sensitive: false }, '')).status, 401);
    assert.equal((await post(first.base, { version: CONSENT_VERSION, sensitive: 'yes' })).status, 400);

    assert.equal((await post(first.base, { version: CONSENT_VERSION, sensitive: false })).status, 200);
    assert.equal((await check(first.base, cookie)).status, 200);
    // Read again each time: a committed transaction replaces the array of the in-memory adapter.
    const stored = () => db.consent as { document: string; version: string; ip: string; withdrawnAt?: Date }[];
    const rows = stored();
    assert.deepEqual(rows.map((r) => r.document), ['terms', 'privacy']);
    assert.deepEqual([rows[0]!.version, rows[0]!.ip], [CONSENT_VERSION, '198.51.100.5']);
    // The same button twice does not write the terms again.
    assert.equal((await post(first.base, { version: CONSENT_VERSION, sensitive: false })).status, 200);
    assert.equal(stored().length, 2);

    // A sensitive app is still closed until the separate consent is given, and withdrawing closes it again.
    assert.equal((await check(first.base, cookie, 'health-log')).status, 403);
    assert.equal((await post(first.base, { version: CONSENT_VERSION, sensitive: true })).status, 200);
    assert.equal(stored().length, 3);
    assert.equal((await post(first.base, { withdraw: true })).status, 200);
    assert.ok(stored().find((r) => r.document === 'sensitive')!.withdrawnAt, 'the withdrawal is recorded');
    assert.equal((await check(first.base, cookie)).status, 200);

    // A newer policy version asks everyone again.
    refused = await check(next.base, cookie);
    assert.deepEqual(await refused.json(), { error: 'consent_required' });
    assert.equal((await post(next.base, { version: '2027-01-01', sensitive: false })).status, 200);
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

type Row = { document: string; version: string; withdrawnAt?: Date | null };
type Stored = { consentVersion?: string | null; sensitiveConsent?: string | null };

/** A signed-in guest on two servers that share one database: the current version, and one after a version bump. */
async function twoVersions(run: (s: { db: Record<string, unknown[]>; old: string; next: string; cookie: string; page: (base: string, path: string) => Promise<string>; post: (base: string, body: unknown) => Promise<Response>; user: () => Stored; rows: () => string[] }) => Promise<void>) {
  const db: Record<string, unknown[]> = { user: [], session: [], account: [], verification: [], passkey: [], rateLimit: [], consent: [] };
  const auth = createAuth(config, memoryAdapter(db), async () => db.user!.length, () => {});
  const options = { baseURL: BASE_URL, rootDomain: config.rootDomain, ping: async () => {} };
  const [old, next] = [await listen(createApp(auth, options)), await listen(createApp(auth, { ...options, consentVersion: NEXT }))];
  try {
    const cookie = sessionCookie(await signInWithGitHub(old.base, { id: 7, email: 'guest@example.net' }, CLIENT));
    await run({
      db, old: old.base, next: next.base, cookie,
      page: async (base, path) => (await (await fetch(base + path, { headers: { cookie } })).text()).replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n))),
      post: (base, body) => fetch(`${base}/account/consent`, { method: 'POST', headers: { 'content-type': 'application/json', cookie, origin: BASE_URL }, body: JSON.stringify(body) }),
      user: () => db.user![0] as Stored,
      rows: () => (db.consent as Row[]).map((r) => `${r.document} ${r.version}${r.withdrawnAt ? ' withdrawn' : ''}`),
    });
  } finally {
    old.server.close();
    next.server.close();
  }
}
const NEXT = '2027-01-01';
/** What the page's consent buttons send, by label. */
const buttons = (html: string) => Object.fromEntries([...html.matchAll(/data-endpoint="\/account\/consent" data-body="(\{.*?\})"[^>]*>([^<]+)</g)].map((m) => [m[2]!, JSON.parse(m[1]!) as unknown]));

test('a page from before a version change records nothing, and says to reload (#154)', async () => {
  await twoVersions(async ({ old, next, page, post, user, rows }) => {
    const stale = buttons(await page(old, '/consent'));
    assert.deepEqual(stale, { 'Agree and continue': { version: CONSENT_VERSION, sensitive: false }, 'Agree, and allow sensitive data': { version: CONSENT_VERSION, sensitive: true } });
    // The last one is a page from before the buttons sent a version.
    for (const body of [...Object.values(stale), { sensitive: true }]) {
      const r = await post(next, body);
      assert.equal(r.status, 409);
      assert.match(((await r.json()) as { message: string }).message, /Reload the page/);
    }
    assert.deepEqual(rows(), []);
    assert.equal(user().consentVersion ?? null, null);
    assert.equal((await post(next, buttons(await page(next, '/consent'))['Agree and continue'])).status, 200);
    assert.deepEqual(rows(), [`terms ${NEXT}`, `privacy ${NEXT}`]);
  });
});

test('withdrawing never accepts the terms, also from an old page and after a version change (#154)', async () => {
  await twoVersions(async ({ old, next, page, post, user, rows }) => {
    assert.equal((await post(old, buttons(await page(old, '/consent'))['Agree, and allow sensitive data'])).status, 200);
    const accepted = [`terms ${CONSENT_VERSION}`, `privacy ${CONSENT_VERSION}`];
    assert.deepEqual(rows(), [...accepted, `sensitive ${CONSENT_VERSION}`]);
    const label = 'Withdraw the sensitive-data consent';
    assert.deepEqual(buttons(await page(old, '/consent'))[label], { withdraw: true });
    assert.deepEqual(buttons(await page(next, '/consent'))[label], { withdraw: true }, 'offered without accepting the new version first');

    assert.equal((await post(next, { withdraw: true })).status, 200);
    assert.deepEqual(rows(), [...accepted, `sensitive ${CONSENT_VERSION} withdrawn`]);
    assert.deepEqual([user().consentVersion, user().sensitiveConsent], [CONSENT_VERSION, null], 'the new version is still not accepted');
  });
});

test('a failure while saving leaves no half record (#154)', async (t) => {
  t.mock.method(console, 'error', () => {});
  const db: Record<string, unknown[]> = { user: [], session: [], account: [], verification: [], passkey: [], rateLimit: [], consent: [] };
  const auth = createAuth(config, memoryAdapter(db), async () => db.user!.length, () => {});
  const { server, base } = await listen(createApp(auth, { baseURL: BASE_URL, rootDomain: config.rootDomain, ping: async () => {} }));
  try {
    const cookie = sessionCookie(await signInWithGitHub(base, { id: 7, email: 'guest@example.net' }, CLIENT));
    const { adapter } = await auth.$context;
    const transaction = adapter.transaction;
    // The user row cannot be saved after the consent rows were written.
    t.mock.method(adapter, 'transaction', (run: Parameters<typeof transaction>[0]) => transaction((db) => run({ ...db, update: async () => Promise.reject(new Error('connection lost')) })));
    const r = await fetch(`${base}/account/consent`, { method: 'POST', headers: { 'content-type': 'application/json', cookie, origin: BASE_URL }, body: JSON.stringify({ version: CONSENT_VERSION, sensitive: true }) });
    assert.equal(r.status, 500);
    assert.deepEqual(db.consent, []);
    assert.equal((db.user![0] as Stored).consentVersion ?? null, null);
  } finally {
    server.close();
  }
});

test('the account page says when a new version needs consent (#154)', async () => {
  await twoVersions(async ({ old, next, page, post }) => {
    assert.equal((await post(old, { version: CONSENT_VERSION, sensitive: true })).status, 200);
    const before = await page(old, '/account');
    assert.doesNotMatch(before, /needs your consent/);
    assert.match(before, /Sensitive data \(health and body\)<\/span><span class="meta">allowed</);
    const after = await page(next, '/account');
    assert.match(after, new RegExp(`version ${NEXT} needs your consent[^<]*<a href="/consent">`));
    assert.match(after, new RegExp(`accepted version ${CONSENT_VERSION}<`));
    assert.match(after, new RegExp(`allowed for version ${CONSENT_VERSION} only`));
  });
  // The owner passes the gate with any version, so nothing is asked.
  const owner = accountPage({ name: 'O', email: 'o@example.com', role: 'owner', consentVersion: CONSENT_VERSION, sensitiveConsent: CONSENT_VERSION }, { linked: [], currentConsent: NEXT });
  assert.doesNotMatch(owner, /needs your consent|only, so not/);
});

test('an open app with sensitive data answers only while the separate consent is given (#164)', async () => {
  // Both sensitive apps of the registry are owner-only, so a guest never gets as far as this rule with them.
  const apps = APPS as Record<string, { name: string; mode: 'open' | 'owner-only'; sensitive?: true }>;
  apps['open-sensitive'] = { name: 'Open and sensitive', mode: 'open', sensitive: true };
  try {
    await twoVersions(async ({ old, cookie, post }) => {
      const check = async () => {
        const r = await fetch(`${old}/api/auth/get-session`, { headers: { cookie, 'x-sirloinbh-app': 'open-sensitive' } });
        return [r.status, ((await r.json()) as { error?: string }).error];
      };
      assert.deepEqual(await check(), [403, 'consent_required']);
      await post(old, { version: CONSENT_VERSION, sensitive: false });
      assert.deepEqual(await check(), [403, 'sensitive_consent_required']);
      await post(old, { version: CONSENT_VERSION, sensitive: true });
      assert.deepEqual(await check(), [200, undefined]);
      await post(old, { withdraw: true });
      assert.deepEqual(await check(), [403, 'sensitive_consent_required']);
    });
  } finally {
    delete apps['open-sensitive'];
  }
});
