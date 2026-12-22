import assert from 'node:assert/strict';
import test from 'node:test';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { createAiUsageReader, sessionCookies } from '../src/ai-usage.js';
import { createApp } from '../src/app.js';
import { type AuthConfig, createAuth } from '../src/auth.js';
import { accountPage } from '../src/pages.js';
import { BASE_URL, sessionCookie, signInWithGitHub } from './github.js';
import { listen } from './listen.js';

const USAGE = { month: '2026-12', tokensUsed: 1234, tokenLimit: 200000 };
const reply = (body: unknown, status = 200) => async () => new Response(JSON.stringify(body), { status });

test('the reader forwards only the shared session cookies and returns the usage', async () => {
  let sent: { cookie?: string } = {};
  const read = createAiUsageReader({ url: 'http://ai/usage', fetch: async (_url, init) => ((sent = init?.headers as { cookie?: string }), new Response(JSON.stringify(USAGE))) });
  assert.deepEqual(await read('a=1; __Secure-sirloinbh.session_token=abc; other=2'), USAGE);
  assert.equal(sent.cookie, '__Secure-sirloinbh.session_token=abc');
  assert.equal(sessionCookies(undefined), '');
});

test('the reader gives null without a session, on a refusal, on bad data and on a network error', async () => {
  const cookie = 'sirloinbh.session_token=abc';
  assert.equal(await createAiUsageReader({ url: 'u', fetch: reply(USAGE) })(undefined), null);
  assert.equal(await createAiUsageReader({ url: 'u', fetch: reply({ error: 'x' }, 401) })(cookie), null);
  assert.equal(await createAiUsageReader({ url: 'u', fetch: reply({ month: 5 }) })(cookie), null);
  assert.equal(await createAiUsageReader({ url: 'u', fetch: async () => Promise.reject(new Error('down')) })(cookie), null);
  assert.deepEqual(await createAiUsageReader({ url: 'u', fetch: reply({ month: '2026-12', tokensUsed: 0, tokenLimit: null }) })(cookie), { month: '2026-12', tokensUsed: 0, tokenLimit: null });
});

test('the section shows the month, the limit and a meter, or says why there is nothing', () => {
  const view = (aiUsage?: Parameters<typeof accountPage>[1]['aiUsage']) => accountPage({ name: 'G', email: 'g@example.net', role: 'user' }, { linked: [], aiUsage });
  const used = view(USAGE);
  assert.match(used, /Tokens used in 2026-12<\/span><span class="meta">of 200,000 this month<\/span><\/span><span class="badge">1,234<\/span>/);
  assert.match(used, /<progress max="200000" value="1234"/);
  assert.match(view({ ...USAGE, tokensUsed: 250000 }), /value="200000"[\s\S]*reached this month's allowance/);
  assert.match(view({ month: '2026-12', tokensUsed: 5, tokenLimit: null }), /no monthly limit/);
  assert.doesNotMatch(view({ month: '2026-12', tokensUsed: 5, tokenLimit: null }), /<progress/);
  assert.match(view(null), /does not answer right now/);
  assert.match(view(), /not available yet/);
});

test('the account page asks shared-ai with the signed-in user\'s own cookies and shows what comes back', async () => {
  const config: AuthConfig = { baseURL: BASE_URL, rootDomain: 'daysofme.com', secret: 'test-secret-that-is-long-enough-for-better-auth-0123456789', allowedEmails: ['owner@example.com'], github: { clientId: 'gh-id', clientSecret: 'gh-secret' }, google: { clientId: 'go-id', clientSecret: 'go-secret' }, production: false };
  const db: Record<string, unknown[]> = { user: [], session: [], account: [], verification: [], passkey: [], rateLimit: [] };
  const auth = createAuth(config, memoryAdapter(db), async () => db.user!.length, () => {});
  const seen: Array<string | undefined> = [];
  const { server, base } = await listen(createApp(auth, { baseURL: BASE_URL, rootDomain: config.rootDomain, ping: async () => {}, aiUsage: async (cookie) => (seen.push(cookie), USAGE) }));
  try {
    const cookie = sessionCookie(await signInWithGitHub(base, { id: 1, email: 'owner@example.com' }, { ip: '203.0.113.7', userAgent: 'test' }));
    const page = await (await fetch(`${base}/account`, { headers: { cookie } })).text();
    assert.match(page, /Tokens used in 2026-12/);
    assert.equal(seen.length, 1);
    assert.equal(seen[0], cookie);
    assert.equal((await fetch(`${base}/account`, { redirect: 'manual' })).status, 303);
    assert.equal(seen.length, 1, 'no usage is read without a session');
  } finally {
    server.close();
  }
});
