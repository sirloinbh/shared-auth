import assert from 'node:assert/strict';
import test from 'node:test';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { createApp } from '../src/app.js';
import { type AuthConfig, createAuth } from '../src/auth.js';
import { CONSENT_VERSION } from '../src/consent.js';
import { createEventSender, signInSecurityEvent } from '../src/security-events.js';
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

type Received = { auth: string | undefined; body: { type: string; userId?: string; ip?: string; details?: Record<string, unknown>; occurredAt: string } };

/** A stand-in for the shared-security intake. */
async function fakeIntake(status = 201) {
  const received: Received[] = [];
  const { server, base } = await listen((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      received.push({ auth: req.headers.authorization, body: JSON.parse(raw) });
      res.statusCode = status;
      res.end('{}');
    });
  });
  return { received, url: `${base}/events`, close: () => void server.close() };
}

test('the sender does nothing without a url or token, and never throws', async () => {
  for (const options of [{}, { url: 'http://x/events' }, { token: 't' }]) {
    const emit = createEventSender({ ...options, fetch: async () => assert.fail('must not send') });
    emit({ type: 'sign_in.success' });
    await emit.idle();
  }
});

test('the sender posts with the bearer token, one at a time in order, and logs a failure once without the token', async () => {
  const intake = await fakeIntake();
  const lines: string[] = [];
  try {
    const emit = createEventSender({ url: intake.url, token: 'secret-token', log: (l) => lines.push(l) });
    emit({ type: 'a.one' });
    emit({ type: 'a.two', userId: 'u1', details: { n: 2 } });
    await emit.idle();
    assert.deepEqual(intake.received.map((r) => r.body.type), ['a.one', 'a.two']);
    assert.equal(intake.received[0]!.auth, 'Bearer secret-token');
    assert.match(intake.received[0]!.body.occurredAt, /^\d{4}-/);
    assert.deepEqual(lines, []);

    const down = createEventSender({ url: 'http://127.0.0.1:1/events', token: 'secret-token', log: (l) => lines.push(l) });
    down({ type: 'x.y' });
    await down.idle();
    assert.equal(lines.length, 1);
    assert.match(lines[0]!, /security_event_failed/);
    assert.doesNotMatch(lines[0]!, /secret-token/);
  } finally {
    intake.close();
  }
});

test('a full queue drops new events and reports the count', async () => {
  const lines: string[] = [];
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => (release = r));
  const emit = createEventSender({ url: 'http://x/events', token: 't', maxQueue: 2, log: (l) => lines.push(l), fetch: async () => (await gate, new Response('{}', { status: 201 })) });
  for (let i = 0; i < 6; i++) emit({ type: `e.${i}` });
  release();
  await emit.idle();
  assert.deepEqual(lines.map((l) => (JSON.parse(l) as { event: string }).event), ['security_event_dropping', 'security_event_dropped']);
  assert.match(lines[1]!, /"count":3/);
});

test('sign-in outcomes become sign_in.success and sign_in.failed with the reason', () => {
  assert.deepEqual(signInSecurityEvent({ outcome: 'success', provider: 'github', userId: 'u1', ip: '1.2.3.4', userAgent: 'ua' }), { type: 'sign_in.success', userId: 'u1', ip: '1.2.3.4', userAgent: 'ua', details: { provider: 'github' } });
  const failed = signInSecurityEvent({ outcome: 'refused_suspended', provider: 'google', userId: 'u2', ip: null, userAgent: null });
  assert.equal(failed.type, 'sign_in.failed');
  assert.deepEqual(failed.details, { provider: 'google', reason: 'suspended' });
});

test('each account action produces its event', async () => {
  const intake = await fakeIntake();
  const db: Record<string, unknown[]> = { user: [], session: [], account: [], verification: [], passkey: [], rateLimit: [], consent: [] };
  const securityEvent = createEventSender({ url: intake.url, token: 'secret-token' });
  const auth = createAuth({ ...config, securityEvent, appEventUrls: [] }, memoryAdapter(db), async () => db.user!.length, (e) => securityEvent(signInSecurityEvent(e)));
  const { server, base } = await listen(createApp(auth, { baseURL: BASE_URL, rootDomain: config.rootDomain, ping: async () => {}, internalToken: 'svc', securityEvent }));
  const types = async () => (await securityEvent.idle(), intake.received.map((r) => r.body.type));
  try {
    const cookie = sessionCookie(await signInWithGitHub(base, { id: 7, email: 'guest@example.net' }, CLIENT));
    const userId = (db.user![0] as { id: string }).id;
    assert.deepEqual((await types()).sort(), ['provider.linked', 'sign_in.success', 'sign_up']);
    const signUp = intake.received.find((r) => r.body.type === 'sign_up')!.body;
    assert.deepEqual([signUp.userId, signUp.ip, signUp.details], [userId, CLIENT.ip, { provider: 'github', role: 'user' }]);
    assert.ok(!JSON.stringify(intake.received).includes('guest@example.net'), 'no email in an event');

    const post = (path: string, body: unknown, headers: Record<string, string> = {}) => fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
    intake.received.length = 0;
    assert.equal((await post('/account/consent', { version: CONSENT_VERSION, sensitive: true }, { cookie, origin: BASE_URL })).status, 200);
    assert.equal((await post('/account/consent', { withdraw: true }, { cookie, origin: BASE_URL })).status, 200);
    assert.deepEqual(await types(), ['consent.accepted', 'consent.withdrawn']);

    intake.received.length = 0;
    assert.equal((await post(`/internal/users/${userId}/suspend`, { reason: 'abuse' }, { authorization: 'Bearer svc' })).status, 200);
    assert.equal((await post(`/internal/users/${userId}/restore`, {}, { authorization: 'Bearer svc' })).status, 200);
    assert.deepEqual(await types(), ['account.suspended', 'account.restored']);

    const again = sessionCookie(await signInWithGitHub(base, { id: 7, email: 'guest@example.net' }, CLIENT));
    intake.received.length = 0;
    assert.equal((await post('/api/auth/sign-out', {}, { cookie: again, origin: BASE_URL })).status, 200);
    assert.deepEqual(await types(), ['session.signed_out']);

    const third = sessionCookie(await signInWithGitHub(base, { id: 7, email: 'guest@example.net' }, CLIENT));
    intake.received.length = 0;
    assert.equal((await post('/api/auth/delete-user', {}, { cookie: third, origin: BASE_URL })).status, 200);
    assert.ok((await types()).includes('account.deleted'));
  } finally {
    server.close();
    intake.close();
  }
});

test('a full queue drops rate-limit events before other types', async () => {
  const sent: string[] = [];
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => (release = r));
  const emit = createEventSender({ url: 'http://x/events', token: 't', maxQueue: 2, log: () => {}, fetch: async (_url, init) => (await gate, sent.push((JSON.parse(String(init!.body)) as { type: string }).type), new Response('{}', { status: 201 })) });
  emit({ type: 'first.in_flight' });
  emit({ type: 'rate_limit.hit' });
  emit({ type: 'sign_up' });
  emit({ type: 'sign_in.success' });
  emit({ type: 'rate_limit.hit' });
  assert.equal(emit.pending(), 3);
  release();
  await emit.idle();
  assert.deepEqual(sent, ['first.in_flight', 'sign_up', 'sign_in.success']);
  assert.equal(emit.pending(), 0);
});

test('client text is cut to what the intake accepts, and an event keeps the time it happened', async () => {
  const bodies: { userAgent: string; ip: string; details: { reason: string; n: number }; occurredAt: string }[] = [];
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => (release = r));
  const emit = createEventSender({ url: 'http://x/events', token: 't', fetch: async (_url, init) => (await gate, bodies.push(JSON.parse(String(init!.body))), new Response('{}', { status: 201 })) });
  emit({ type: 'a.one' });
  emit({ type: 'a.two', userAgent: 'u'.repeat(5000), ip: '1'.repeat(200), details: { reason: 'r'.repeat(5000), n: 2 } });
  const queuedBy = new Date().toISOString();
  await new Promise((r) => setTimeout(r, 30));
  release();
  await emit.idle();
  const two = bodies[1]!;
  assert.deepEqual([two.userAgent.length, two.ip.length, two.details.reason.length, two.details.n], [512, 64, 256, 2]);
  assert.ok(two.occurredAt <= queuedBy, 'the time of the event, not of the send');
});
