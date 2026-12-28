import assert from 'node:assert/strict';
import test from 'node:test';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { createApp } from '../src/app.js';
import { type AuthConfig, createAuth } from '../src/auth.js';
import { createPlanReader } from '../src/plan-reader.js';
import { loadConfig } from '../src/config.js';
import { BASE_URL, sessionCookie, signInWithGitHub } from './github.js';
import { listen } from './listen.js';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

test('the reader asks billing with the token, caches the answer and shares concurrent requests', async () => {
  const calls: { url: string; auth: string | null }[] = [];
  let clock = 0;
  const reader = createPlanReader({
    url: 'http://billing/internal/plans/',
    token: 't0k',
    now: () => clock,
    fetch: (async (url: string, init: RequestInit) => {
      calls.push({ url, auth: new Headers(init.headers).get('authorization') });
      return json({ plan: 'donor' });
    }) as never,
  });
  assert.deepEqual(await Promise.all([reader('u 1'), reader('u 1')]), ['donor', 'donor']);
  assert.deepEqual(calls, [{ url: 'http://billing/internal/plans/u%201', auth: 'Bearer t0k' }]);
  clock = 14_999;
  await reader('u 1');
  assert.equal(calls.length, 1);
  clock = 15_001;
  await reader('u 1');
  assert.equal(calls.length, 2);
});

test('billing down, refusing or answering nonsense means free, kept for a short while', async () => {
  for (const answer of [() => Promise.reject(new Error('down')), async () => json({ error: 'x' }, 503), async () => json({ plan: 'Evil Plan!' }), async () => json({ plan: 5 }), async () => new Response('not json')]) {
    let clock = 0;
    let calls = 0;
    const reader = createPlanReader({ url: 'http://billing/p', token: 't', now: () => clock, fetch: (async () => (calls++, answer())) as never });
    assert.equal(await reader('u'), 'free');
    assert.equal(await reader('u'), 'free');
    assert.equal(calls, 1);
    clock = 10_001;
    await reader('u');
    assert.equal(calls, 2);
  }
});

test('config turns the reader on only with BILLING_API_TOKEN', () => {
  const env = { BETTER_AUTH_URL: 'http://x', ROOT_DOMAIN: 'd.com', BETTER_AUTH_SECRET: 's', ALLOWED_EMAILS: 'a@b.c', GITHUB_CLIENT_ID: 'a', GITHUB_CLIENT_SECRET: 'b', GOOGLE_CLIENT_ID: 'c', GOOGLE_CLIENT_SECRET: 'd', DATABASE_URL: 'postgres://x' };
  assert.equal(loadConfig(env).planReader, undefined);
  assert.equal(typeof loadConfig({ ...env, BILLING_API_TOKEN: 'tok' }).planReader, 'function');
});

test('the session shows the plan from billing, and free when billing is down', async () => {
  let billing: 'donor' | 'down' = 'donor';
  let clock = 0;
  const planReader = createPlanReader({ url: 'http://billing/p', token: 't', now: () => clock, fetch: (async () => (billing === 'down' ? Promise.reject(new Error('down')) : json({ plan: billing }))) as never });
  const config: AuthConfig = { baseURL: BASE_URL, rootDomain: 'daysofme.com', secret: 'test-secret-that-is-long-enough-for-better-auth-0123456789', allowedEmails: ['owner@example.com'], mode: 'open', github: { clientId: 'a', clientSecret: 'b' }, google: { clientId: 'c', clientSecret: 'd' }, production: false, planReader };
  const db: Record<string, unknown[]> = { user: [], session: [], account: [], verification: [], passkey: [], rateLimit: [], consent: [] };
  const auth = createAuth(config, memoryAdapter(db), async () => db.user!.length, () => {});
  const { server, base } = await listen(createApp(auth, { baseURL: BASE_URL, rootDomain: config.rootDomain, ping: async () => {} }));
  try {
    const cookie = sessionCookie(await signInWithGitHub(base, { id: 9, email: 'guest@example.net' }, { ip: '203.0.113.9', userAgent: 'Mozilla/5.0' }));
    const plan = async () => ((await (await fetch(`${base}/api/auth/get-session`, { headers: { cookie, 'x-real-ip': '203.0.113.200' } })).json()) as { user: { plan: string } }).user.plan;
    assert.equal(await plan(), 'donor');
    billing = 'down';
    clock = 20_000;
    assert.equal(await plan(), 'free');
    const page = await (await fetch(`${base}/account`, { headers: { cookie } })).text();
    assert.match(page, /free/i);
  } finally {
    server.close();
  }
});
