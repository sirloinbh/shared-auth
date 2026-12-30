import assert from 'node:assert/strict';
import test from 'node:test';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { createApp } from '../src/app.js';
import { type AuthConfig, createAuth } from '../src/auth.js';
import { accountPage } from '../src/pages.js';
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
  for (const bad of [{ name: '' }, { name: 'x'.repeat(61) }, { name: 'a\u0000b' }, { name: 5 }, { timeZone: 'Mars/Base' }, { timeZone: '' }, { timeZone: '+09:00' }, { timeZone: '-05' }, { timeZone: ' UTC' }, { timeZone: 9 }, { locale: 'not a tag' }, { locale: '' }, {}]) {
    assert.ok('problem' in checkProfile(bad), JSON.stringify(bad));
  }
  // Names the runtime knows but does not list (#160).
  for (const timeZone of ['UTC', 'Asia/Kolkata']) assert.deepEqual(checkProfile({ timeZone }), { update: { timeZone } });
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
    assert.match(page, /<option value="UTC">/);
    for (const timeZone of ['UTC', 'Asia/Kolkata']) {
      assert.equal((await save({ timeZone })).status, 200, timeZone);
      assert.equal((await get()).timeZone, timeZone);
      assert.ok((await (await fetch(`${base}/account`, { headers: { cookie } })).text()).includes(`Times are in ${timeZone}.`), timeZone);
    }
    assert.match(await (await fetch(`${base}/assets/forms.js`)).text(), /form\[data-endpoint\]/);
  } finally {
    server.close();
  }
});

test('the account page shows session and passkey times in the zone of the user, and names it (#160)', () => {
  const at = new Date('2026-12-29T20:30:00Z');
  const page = (timeZone?: string) =>
    accountPage({ name: 'G', email: 'g@example.net', role: 'user', ...(timeZone ? { timeZone } : {}) }, { linked: [], sessions: [{ id: 's1', current: true, device: 'Chrome on Windows', ip: null, createdAt: at, lastUsedAt: at }], passkeys: [{ id: 'k1', name: 'Phone', createdAt: at }] });
  for (const [zone, shown, name] of [['UTC', '29 Dec 2026, 20:30', 'UTC'], ['Asia/Kolkata', '30 Dec 2026, 02:00', 'Asia/Kolkata'], [undefined, '30 Dec 2026, 05:30', 'Asia/Seoul'], ['Mars/Base', '30 Dec 2026, 05:30', 'Asia/Seoul']] as const) {
    const html = page(zone);
    assert.equal(html.split(`<time datetime="2026-12-29T20:30:00.000Z">${shown}</time>`).length - 1, 3, String(zone));
    assert.equal(html.split(`Times are in ${name}.`).length - 1, 2, String(zone));
  }
});
