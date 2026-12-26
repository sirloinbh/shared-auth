import assert from 'node:assert/strict';
import test from 'node:test';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { appMode, returnMode } from '../src/apps.js';
import { createApp } from '../src/app.js';
import { type AuthConfig, createAuth } from '../src/auth.js';
import { CONSENT_VERSION } from '../src/consent.js';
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

test('workout-memo, health-log and the wiki are owner-only; other and unknown apps are open', () => {
  assert.equal(appMode('workout-memo'), 'owner-only');
  assert.equal(appMode('health-log'), 'owner-only');
  assert.equal(appMode('wiki'), 'owner-only');
  assert.equal(returnMode('https://wiki.daysofme.com/course/cache/'), 'owner-only');
  assert.equal(appMode('study-log'), 'open');
  assert.equal(appMode('new-app'), 'open');
  assert.equal(appMode(undefined), 'open');
  assert.equal(returnMode('https://health-log.daysofme.com/x'), 'owner-only');
  assert.equal(returnMode('https://study-log.daysofme.com/'), 'open');
  assert.equal(returnMode('not a url'), 'open');
});

test('an outside user gets into an open app and a 403 in an owner-only app; the owner gets into both', async () => {
  const db: Record<string, unknown[]> = { user: [], session: [], account: [], verification: [], passkey: [], rateLimit: [] };
  const auth = createAuth(config, memoryAdapter(db), async () => db.user!.length, () => {});
  const { server, base } = await listen(createApp(auth, { baseURL: BASE_URL, rootDomain: config.rootDomain, ping: async () => {} }));
  try {
    const guest = sessionCookie(await signInWithGitHub(base, { id: 7, email: 'guest@example.net' }, CLIENT));
    // The guest has accepted the current terms (the consent gate has its own test).
    await (await auth.$context).internalAdapter.updateUser((db.user![0] as { id: string }).id, { consentVersion: CONSENT_VERSION });
    const owner = sessionCookie(await signInWithGitHub(base, { id: 1, email: 'owner@example.com' }, { ...CLIENT, ip: '203.0.113.10' }));
    const check = (cookie: string, appName?: string) => fetch(`${base}/api/auth/get-session`, { headers: { cookie, ...(appName ? { 'x-sirloinbh-app': appName } : {}) } });
    assert.equal((await check(guest, 'study-log')).status, 200);
    assert.equal((await check(guest)).status, 200);
    const refused = await check(guest, 'workout-memo');
    assert.equal(refused.status, 403);
    assert.deepEqual(await refused.json(), { error: 'owner_only' });
    assert.equal((await check(guest, 'health-log')).status, 403);
    assert.equal((await check(guest, 'wiki')).status, 403);
    assert.equal((await check(owner, 'wiki')).status, 200);
    assert.equal((await check(owner, 'workout-memo')).status, 200);
    assert.equal((await check(owner, 'health-log')).status, 200);

    // The sign-in page does not send a non-owner on to an owner-only app.
    const to = (app: string) => `${base}/sign-in?returnTo=${encodeURIComponent(`https://${app}.daysofme.com/`)}`;
    const page = await fetch(to('workout-memo'), { headers: { cookie: guest }, redirect: 'manual' });
    assert.equal(page.status, 403);
    assert.match(await page.text(), /This app is private/);
    assert.equal((await fetch(to('study-log'), { headers: { cookie: guest }, redirect: 'manual' })).status, 303);
    assert.equal((await fetch(to('workout-memo'), { headers: { cookie: owner }, redirect: 'manual' })).status, 303);
  } finally {
    server.close();
  }
});
