import assert from 'node:assert/strict';
import test from 'node:test';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { createApp } from '../src/app.js';
import { type AuthConfig, createAuth } from '../src/auth.js';
import { REFUSALS } from '../src/rules.js';
import type { SignInEvent } from '../src/signin-log.js';
import { BASE_URL, linkGitHub, sessionCookie, signInWithGitHub } from './github.js';
import { listen } from './listen.js';

const config: AuthConfig = {
  baseURL: BASE_URL,
  rootDomain: 'daysofme.com',
  secret: 'test-secret-that-is-long-enough-for-better-auth-0123456789',
  allowedEmails: ['owner@example.com'],
  github: { clientId: 'gh-id', clientSecret: 'gh-secret' },
  google: { clientId: 'go-id', clientSecret: 'go-secret' },
  production: false,
};
const client = (ip: string) => ({ ip, userAgent: 'test' });

type Account = { providerId: string; accountId: string; userId: string };

async function withServer(run: (base: string, db: Record<string, unknown[]>, auth: ReturnType<typeof createAuth>, events: SignInEvent[]) => Promise<void>) {
  const db: Record<string, unknown[]> = { user: [], session: [], account: [], verification: [], passkey: [], rateLimit: [], consent: [] };
  const events: SignInEvent[] = [];
  const auth = createAuth(config, memoryAdapter(db), async () => db.user!.length, (e) => events.push(e));
  const { server, base } = await listen(createApp(auth, { baseURL: BASE_URL, rootDomain: config.rootDomain, ping: async () => {} }));
  try {
    await run(base, db, auth, events);
  } finally {
    server.close();
  }
}

test('an unverified provider email does not create a user, even for an allowed address', async () => {
  await withServer(async (base, db, _auth, events) => {
    const r = await signInWithGitHub(base, { id: 1, email: 'owner@example.com', verified: false }, client('203.0.113.110'));
    assert.match(r.headers.get('location') ?? '', /error=email_unverified/);
    assert.equal(db.user!.length, 0);
    assert.equal(db.session!.length, 0);
    assert.deepEqual(events.map((e) => e.outcome), ['refused_unverified_email']);
  });
});

test('a sign-in is not attached to an existing user by matching address, verified or not', async () => {
  await withServer(async (base, db, auth) => {
    const ctx = await auth.$context;
    await ctx.internalAdapter.createUser({ email: 'owner@example.com', name: 'Owner', emailVerified: true });
    for (const [verified, ip] of [[false, '203.0.113.111'], [true, '203.0.113.112']] as const) {
      const r = await signInWithGitHub(base, { id: 2, email: 'owner@example.com', verified }, client(ip));
      assert.match(r.headers.get('location') ?? '', /error=account_not_linked/);
    }
    assert.equal(db.account!.length, 0);
    assert.equal(db.session!.length, 0);
    const page = await (await fetch(`${base}/sign-in?error=account_not_linked`)).text();
    assert.ok(page.includes(REFUSALS.second_user));
  });
});

test('a linked account still signs in, and /account links a verified email that differs but not an unverified one', async () => {
  await withServer(async (base, db) => {
    const first = await signInWithGitHub(base, { id: 1, email: 'owner@example.com' }, client('203.0.113.113'));
    const cookie = sessionCookie(first);
    const bad = await linkGitHub(base, cookie, { id: 3, email: 'other@example.net', verified: false }, client('203.0.113.114'));
    assert.match(bad.headers.get('location') ?? '', /error=unable_to_link_account/);
    assert.equal(db.account!.length, 1);
    const good = await linkGitHub(base, cookie, { id: 4, email: 'other@example.net' }, client('203.0.113.115'));
    assert.equal(good.headers.get('location'), '/account');
    assert.deepEqual((db.account as Account[]).map((a) => a.accountId), ['1', '4']);
    // The existing account is found by the provider's id, so it signs in whatever the provider now says about the email.
    const again = await signInWithGitHub(base, { id: 1, email: 'owner@example.com', verified: false }, client('203.0.113.116'));
    assert.ok(sessionCookie(again));
    assert.equal(db.user!.length, 1);
  });
});
