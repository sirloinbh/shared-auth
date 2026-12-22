import assert from 'node:assert/strict';
import test from 'node:test';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { type AuthConfig, createAuth } from '../src/auth.js';
import { createSignupLimiter, parseSignupLimits } from '../src/signup-limit.js';

const config: AuthConfig = {
  baseURL: 'http://localhost:3110',
  rootDomain: 'daysofme.com',
  secret: 'test-secret-that-is-long-enough-for-better-auth-0123456789',
  allowedEmails: ['owner@example.com'],
  mode: 'open',
  github: { clientId: 'gh-id', clientSecret: 'gh-secret' },
  google: { clientId: 'go-id', clientSecret: 'go-secret' },
  production: false,
};

test('the limits default to 5 per IP per hour and 200 per day, and a bad value stops the start', () => {
  assert.deepEqual(parseSignupLimits({}), { perIpPerHour: 5, perDay: 200 });
  assert.deepEqual(parseSignupLimits({ SIGNUP_LIMIT_PER_IP_HOUR: '2', SIGNUP_LIMIT_PER_DAY: '0' }), { perIpPerHour: 2, perDay: 0 });
  assert.throws(() => parseSignupLimits({ SIGNUP_LIMIT_PER_DAY: 'many' }), /SIGNUP_LIMIT_PER_DAY/);
});

test('the sixth sign-up from one IP in an hour and the day cap are refused, and the counts reset after the window', () => {
  let at = 0;
  const limiter = createSignupLimiter({ perIpPerHour: 5, perDay: 8 }, () => at);
  for (let i = 0; i < 5; i++) assert.equal(limiter.take('203.0.113.1'), null);
  assert.equal(limiter.take('203.0.113.1'), 'ip');
  assert.equal(limiter.take('203.0.113.2'), null, 'another IP is not affected');
  assert.equal(limiter.take('203.0.113.3'), null);
  assert.equal(limiter.take('203.0.113.4'), null);
  assert.equal(limiter.take('203.0.113.5'), 'day', '8 sign-ups so far today');
  at += 61 * 60 * 1000;
  assert.equal(limiter.take('203.0.113.1'), 'day', 'the hour passed but the day has not');
  at += 24 * 60 * 60 * 1000;
  assert.equal(limiter.take('203.0.113.1'), null);
  assert.equal(limiter.take(null), null, 'an unknown IP counts only against the day');
});

const newDb = () => ({ user: [], session: [], account: [], verification: [], passkey: [], rateLimit: [], consent: [] }) as Record<string, unknown[]>;
const recorder = () => {
  const events: string[] = [];
  return { events, securityEvent: Object.assign((e: { type: string }) => void events.push(e.type), { idle: async () => {} }) };
};

test('without a request IP only the day limit applies', async () => {
  const db = newDb();
  const auth = createAuth({ ...config, signupLimits: { perIpPerHour: 1, perDay: 0 } }, memoryAdapter(db), async () => 0, () => {});
  const users = (await auth.$context).internalAdapter;
  await users.createUser({ email: 'a@example.net', name: 'A', emailVerified: true });
  await users.createUser({ email: 'b@example.net', name: 'B', emailVerified: true });
  assert.equal(db.user!.length, 2);
});

test('a refused sign-up creates no user, says why, and never refuses the owner', async () => {
  const db = newDb();
  const logs: string[] = [];
  const { events, securityEvent } = recorder();
  const auth = createAuth({ ...config, signupLimits: { perIpPerHour: 0, perDay: 1 }, securityEvent }, memoryAdapter(db), async () => 0, (e) => void logs.push(e.outcome));
  const users = (await auth.$context).internalAdapter;
  await users.createUser({ email: 'a@example.net', name: 'A', emailVerified: true });
  await assert.rejects(users.createUser({ email: 'b@example.net', name: 'B', emailVerified: true }), { body: { code: 'signup_limited', message: 'Too many new accounts were created just now. Try again in a while.' } });
  await users.createUser({ email: 'owner@example.com', name: 'Owner', emailVerified: true });
  assert.equal(db.user!.length, 2);
  assert.deepEqual(logs, ['refused_signup_limited']);
  assert.deepEqual(events, ['sign_up', 'sign_up.refused', 'sign_up']);
});
