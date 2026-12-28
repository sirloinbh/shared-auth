import assert from 'node:assert/strict';
import test from 'node:test';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { createApp } from '../src/app.js';
import { type AuthConfig, createAuth } from '../src/auth.js';
import { checkProfile } from '../src/profile.js';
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

test('the profile check trims the name and accepts only real time zones and language tags', () => {
  assert.deepEqual(checkProfile({ name: '  Min   Jun  ', timeZone: 'Europe/London', locale: 'en-us' }), { update: { name: 'Min Jun', timeZone: 'Europe/London', locale: 'en-US' } });
  assert.deepEqual(checkProfile({ removeImage: true }), { update: { image: null } });
  for (const bad of [{ name: '' }, { name: 'x'.repeat(61) }, { name: 'a\u0000b' }, { name: 5 }, { timeZone: 'Mars/Base' }, { timeZone: '' }, { locale: 'not a tag' }, { locale: '' }, {}]) {
    assert.ok('problem' in checkProfile(bad), JSON.stringify(bad));
  }
  // Fields that are not profile fields are ignored, so a role cannot be sent through this route.
  assert.ok('problem' in checkProfile({ role: 'owner', plan: 'pro' } as never));
});

test('a profile change shows in the next session check, and the route guards hold', async () => {
  const db: Record<string, unknown[]> = { user: [], session: [], account: [], verification: [], passkey: [], rateLimit: [], consent: [] };
  const auth = createAuth(config, memoryAdapter(db), async () => db.user!.length, () => {});
  const { server, base } = await listen(createApp(auth, { baseURL: BASE_URL, rootDomain: config.rootDomain, ping: async () => {} }));
  try {
    const cookie = sessionCookie(await signInWithGitHub(base, { id: 7, email: 'guest@example.net' }, CLIENT));
    const get = async () => ((await (await fetch(`${base}/api/auth/get-session`, { headers: { cookie, 'x-real-ip': '203.0.113.200' } })).json()) as { user: { name: string; timeZone: string; locale: string; role: string } }).user;
    const first = await get();
    assert.deepEqual([first.timeZone, first.locale], ['Asia/Seoul', 'ko']);
    const save = (body: unknown, c = cookie, origin: string | null = BASE_URL) => fetch(`${base}/account/profile`, { method: 'POST', headers: { 'content-type': 'application/json', ...(c ? { cookie: c } : {}), ...(origin ? { origin } : {}) }, body: JSON.stringify(body) });
    assert.equal((await save({ name: 'Min' }, cookie, null)).status, 403);
    assert.equal((await save({ name: 'Min' }, '')).status, 401);
    assert.equal((await save({ timeZone: 'Mars/Base' })).status, 400);
    assert.equal((await save({ name: 'Min', timeZone: 'America/New_York', locale: 'en' })).status, 200);
    const after = await get();
    assert.deepEqual([after.name, after.timeZone, after.locale, after.role], ['Min', 'America/New_York', 'en', 'user']);
    const page = await (await fetch(`${base}/account`, { headers: { cookie } })).text();
    assert.match(page, /<form class="form" data-endpoint="\/account\/profile"/);
    assert.match(page, /name="name" value="Min"/);
    assert.match(page, /<script src="\/assets\/forms\.js"><\/script>/);
    assert.match(await (await fetch(`${base}/assets/forms.js`)).text(), /form\[data-endpoint\]/);
  } finally {
    server.close();
  }
});
