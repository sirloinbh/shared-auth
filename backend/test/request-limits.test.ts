import assert from 'node:assert/strict';
import test from 'node:test';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { createApp } from '../src/app.js';
import { type AuthConfig, createAuth } from '../src/auth.js';
import { CONSENT_VERSION } from '../src/consent.js';
import { createLimiter } from '../src/request-limits.js';
import { BASE_URL, sessionCookie, signInWithGitHub } from './github.js';
import { listen } from './listen.js';

const config: AuthConfig = { baseURL: BASE_URL, rootDomain: 'daysofme.com', secret: 'test-secret-that-is-long-enough-for-better-auth-0123456789', allowedEmails: ['owner@example.com'], mode: 'open', github: { clientId: 'gh-id', clientSecret: 'gh-secret' }, google: { clientId: 'go-id', clientSecret: 'go-secret' }, production: false };

test('a window ends, and the oldest key makes room in a full map', () => {
  let time = 0;
  const limit = createLimiter({ max: 1, windowMs: 1000, maxKeys: 2, now: () => time });
  assert.equal(limit('a'), 0);
  assert.equal(limit('a'), 1);
  time = 1000;
  assert.equal(limit('a'), 0);
  limit('b');
  limit('c'); // drops a
  assert.equal(limit('a'), 0);
});

async function serve(run: (base: string, db: Record<string, unknown[]>, hits: [string | null, string][]) => Promise<void>) {
  const db: Record<string, unknown[]> = { user: [], session: [], account: [], verification: [], passkey: [], rateLimit: [], consent: [] };
  const hits: [string | null, string][] = [];
  const auth = createAuth(config, memoryAdapter(db), async () => db.user!.length, () => {});
  const rateLimits = { hit: (ip: string | null, path: string) => void hits.push([ip, path]), flush: () => {}, close: () => {} };
  const { server, base } = await listen(createApp(auth, { baseURL: BASE_URL, rootDomain: config.rootDomain, ping: async () => {}, rateLimits }));
  try {
    await run(base, db, hits);
  } finally {
    server.close();
  }
}

test('a burst on the account pages or the avatar route answers 429 per client IP, and session checks keep working', async () => {
  await serve(async (base, _db, hits) => {
    for (const [path, max] of [['/account', 60], ['/avatars/nobody', 120], ['/about', 300]] as const) {
      const get = (ip?: string) => fetch(`${base}${path}`, { redirect: 'manual', headers: ip ? { 'x-real-ip': ip } : {} });
      for (let i = 0; i < max; i++) assert.notEqual((await get('203.0.113.5')).status, 429);
      const over = await get('203.0.113.5');
      assert.equal(over.status, 429, path);
      assert.ok(Number(over.headers.get('retry-after')) > 0);
      assert.equal(over.headers.get('x-content-type-options'), 'nosniff');
      assert.notEqual((await get('203.0.113.6')).status, 429, 'another address has its own count');
      assert.notEqual((await get()).status, 429, 'a request from the private network is not limited');
    }
    assert.deepEqual(hits, [['203.0.113.5', '/account'], ['203.0.113.5', '/avatars/nobody'], ['203.0.113.5', '/about']]);
    for (const path of ['/api/auth/get-session', '/api/health']) assert.equal((await fetch(`${base}${path}`, { headers: { 'x-real-ip': '203.0.113.5' } })).status, 200, path);
  });
});

test('saving the consent choice is limited per user', async () => {
  await serve(async (base, db) => {
    const cookie = sessionCookie(await signInWithGitHub(base, { id: 7, email: 'guest@example.net' }, { ip: '203.0.113.9', userAgent: 'test' }));
    const save = (sensitive: boolean, ip: string) => fetch(`${base}/account/consent`, { method: 'POST', headers: { 'content-type': 'application/json', origin: BASE_URL, cookie, 'x-real-ip': ip }, body: JSON.stringify(sensitive ? { version: CONSENT_VERSION, sensitive } : { withdraw: true }) });
    for (let i = 0; i < 10; i++) assert.equal((await save(i % 2 === 0, '203.0.113.9')).status, 200);
    const rows = db.consent!.length;
    assert.equal((await save(true, '203.0.113.99')).status, 429, 'a new address does not reset it');
    assert.equal(db.consent!.length, rows);
    const sensitive = (db.consent as { document: string; withdrawnAt?: Date | null }[]).filter((r) => r.document === 'sensitive');
    assert.equal(sensitive.length, 5);
    assert.ok(sensitive.every((r) => r.withdrawnAt), 'each withdrawal closed the open record');
  });
});
