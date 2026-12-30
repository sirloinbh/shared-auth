import assert from 'node:assert/strict';
import test from 'node:test';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { createApp } from '../src/app.js';
import { type AuthConfig, createAuth } from '../src/auth.js';
import { CONSENT_VERSION } from '../src/consent.js';
import { loadLegal, missingLegal } from '../src/legal.js';
import { accountPage, privacyPage, termsPage } from '../src/pages.js';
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

test('the legal settings are read from the environment, and what is missing is named', () => {
  assert.deepEqual(missingLegal(loadLegal({})), ['OPERATOR_NAME', 'PRIVACY_OFFICER_NAME', 'PRIVACY_CONTACT_EMAIL']);
  const set = loadLegal({ OPERATOR_NAME: ' Acme ', PRIVACY_OFFICER_NAME: 'Kim', PRIVACY_CONTACT_EMAIL: 'privacy@example.com' });
  assert.deepEqual(set, { operator: 'Acme', officerName: 'Kim', contactEmail: 'privacy@example.com' });
  assert.deepEqual(missingLegal(set), []);
});

async function serve(legal = loadLegal({}), run: (base: string, auth: ReturnType<typeof createAuth>, db: Record<string, unknown[]>) => Promise<void>) {
  const db: Record<string, unknown[]> = { user: [], session: [], account: [], verification: [], passkey: [], rateLimit: [], consent: [] };
  const auth = createAuth(config, memoryAdapter(db), async () => db.user!.length, () => {});
  const { server, base } = await listen(createApp(auth, { baseURL: BASE_URL, rootDomain: config.rootDomain, ping: async () => {}, legal }));
  try {
    await run(base, auth, db);
  } finally {
    server.close();
  }
}

test('the policy names the officer and contact when set, and shows a draft notice with [not set] when not', async () => {
  await serve(loadLegal({}), async (base) => {
    const privacy = await (await fetch(`${base}/privacy`)).text();
    assert.match(privacy, /<strong>Draft\.<\/strong>[^<]*OPERATOR_NAME, PRIVACY_OFFICER_NAME, PRIVACY_CONTACT_EMAIL/);
    assert.match(privacy, /Privacy officer: <strong>\[not set\]<\/strong>/);
    assert.match((await (await fetch(`${base}/terms`)).text()), /Draft\./);
  });
  await serve(loadLegal({ OPERATOR_NAME: 'Acme <Co>', PRIVACY_OFFICER_NAME: 'Kim', PRIVACY_CONTACT_EMAIL: 'privacy@example.com' }), async (base) => {
    const privacy = await (await fetch(`${base}/privacy`)).text();
    assert.doesNotMatch(privacy, /Draft\.|\[not set\]/);
    assert.match(privacy, /Operator: Acme &#60;Co&#62;\. Privacy officer: Kim\. Contact: privacy@example\.com\./);
    assert.match(await (await fetch(`${base}/terms`)).text(), /Contact: privacy@example\.com/);
  });
});

test('the policy covers what the law asks for: items, purpose, retention, handlers, transfers abroad, sensitive data, rights, breach notice', async () => {
  await serve(loadLegal({}), async (base) => {
    const privacy = await (await fetch(`${base}/privacy`)).text();
    for (const text of [/What is collected and why/, /How long it is kept/, /Amazon Web Services/, /Anthropic \(the Claude API, United States\)/, /Sensitive information/, /separate consent/, /download your account data/, /within 72 hours/, /Personal Information Protection Commission/, /Version \d{4}-\d{2}-\d{2}/]) assert.match(privacy, text);
    assert.match(await (await fetch(`${base}/terms`)).text(), /Version \d{4}-\d{2}-\d{2}/);
    const about = await (await fetch(`${base}/about`)).text();
    assert.doesNotMatch(about, /nobody else can create an account/);
  });
});

test('the data download holds the user own data and no token or secret, and needs a session', async () => {
  await serve(loadLegal({}), async (base, auth, db) => {
    assert.equal((await fetch(`${base}/account/export`, { redirect: 'manual' })).status, 303);
    const cookie = sessionCookie(await signInWithGitHub(base, { id: 7, email: 'guest@example.net' }, CLIENT));
    await signInWithGitHub(base, { id: 8, email: 'other@example.net' }, { ...CLIENT, ip: '203.0.113.20' });
    await fetch(`${base}/account/consent`, { method: 'POST', headers: { 'content-type': 'application/json', cookie, origin: BASE_URL }, body: JSON.stringify({ version: CONSENT_VERSION, sensitive: false }) });
    const r = await fetch(`${base}/account/export`, { headers: { cookie } });
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-disposition') ?? '', /attachment; filename="daysofme-account-data\.json"/);
    const text = await r.text();
    const data = JSON.parse(text) as { profile: { email: string; role: string }; signInMethods: { provider: string }[]; consents: { document: string }[]; sessions: unknown[] };
    assert.equal(data.profile.email, 'guest@example.net');
    assert.deepEqual(data.signInMethods.map((m) => m.provider), ['github']);
    assert.deepEqual(data.consents.map((c) => c.document), ['terms', 'privacy']);
    assert.equal(data.sessions.length, 1);
    assert.ok(!text.includes('other@example.net'), 'no other user');
    for (const secret of ['gh-token', 'accessToken', 'refreshToken', 'password', 'token', '"secret"']) assert.ok(!text.includes(secret), secret);
    void auth;
    void db;
  });
});

test('the pages promise deletion in every app only when apps receive it (#151)', async () => {
  const user = { name: 'Guest', email: 'g@example.net', role: 'user' };
  const texts = (appsDelete?: boolean) => {
    const legal = loadLegal({});
    const option = appsDelete === undefined ? {} : { appsDelete };
    return { account: accountPage(user, { linked: [], ...option }), terms: termsPage(legal, 'v', appsDelete), privacy: privacyPage(legal, 'v', appsDelete) };
  };
  const promise = /every app to delete|all your data in every app|removes your data in every app|removed from every app|every app removes/;
  for (const [name, html] of Object.entries(texts())) {
    assert.doesNotMatch(html, promise, name);
    assert.match(html, /data you entered in the apps/, name);
  }
  for (const [name, html] of Object.entries(texts(true))) {
    assert.match(html, promise, name);
    assert.doesNotMatch(html, /data you entered in the apps/, name);
  }
  await serve(loadLegal({}), async (base) => {
    for (const path of ['/terms', '/privacy']) assert.doesNotMatch(await (await fetch(base + path)).text(), promise, path);
  });
});
