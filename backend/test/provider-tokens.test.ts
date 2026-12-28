import assert from 'node:assert/strict';
import test from 'node:test';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { createApp } from '../src/app.js';
import { type AuthConfig, createAuth } from '../src/auth.js';
import { BASE_URL, sessionCookie, signInWithGitHub } from './github.js';
import { listen } from './listen.js';

const config: AuthConfig = { baseURL: BASE_URL, rootDomain: 'daysofme.com', secret: 'test-secret-that-is-long-enough-for-better-auth-0123456789', allowedEmails: ['owner@example.com'], mode: 'open', github: { clientId: 'gh-id', clientSecret: 'gh-secret' }, google: { clientId: 'go-id', clientSecret: 'go-secret' }, production: false };

test('no provider token is stored, at the first sign-in or a later one', async () => {
  const db: Record<string, unknown[]> = { user: [], session: [], account: [], verification: [], passkey: [], rateLimit: [], consent: [] };
  const auth = createAuth(config, memoryAdapter(db), async () => db.user!.length, () => {});
  const { server, base } = await listen(createApp(auth, { baseURL: BASE_URL, rootDomain: config.rootDomain, ping: async () => {} }));
  try {
    for (let i = 0; i < 2; i++) {
      const res = await signInWithGitHub(base, { id: 7, email: 'guest@example.net' }, { ip: '203.0.113.9', userAgent: 'test' });
      assert.ok(sessionCookie(res), 'the sign-in still works');
      assert.equal(db.account!.length, 1);
      const account = db.account![0] as Record<string, unknown>;
      assert.equal(account.accountId, '7');
      for (const field of ['accessToken', 'refreshToken', 'idToken']) assert.ok(!account[field], field);
    }
    assert.equal(db.session!.length, 2);
  } finally {
    server.close();
  }
});
