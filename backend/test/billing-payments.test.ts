import assert from 'node:assert/strict';
import test from 'node:test';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { createApp } from '../src/app.js';
import { type AuthConfig, createAuth } from '../src/auth.js';
import { createPaymentsReader, type PaymentLine } from '../src/billing-payments.js';
import { accountPage } from '../src/pages.js';
import { BASE_URL, sessionCookie, signInWithGitHub } from './github.js';
import { listen } from './listen.js';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const row = (over: Record<string, unknown> = {}) => ({ id: 'don_1', userId: 'u1', amount: 5000, status: 'paid', createdAt: '2026-12-17T01:02:03.000Z', receiptUrl: 'https://receipt.example/1', refunds: [], ...over });

test('the reader asks for one user with the token and keeps only well-formed rows of that user', async () => {
  const seen: { url: string; auth: string | null }[] = [];
  const read = createPaymentsReader({
    url: 'http://billing/internal/payments',
    token: 't0k',
    fetch: (async (url: string, init: RequestInit) => {
      seen.push({ url, auth: new Headers(init.headers).get('authorization') });
      return json({ payments: [row(), row({ id: 'don_2', userId: 'someone-else' }), row({ id: 'don_3', amount: '5' }), row({ id: 'don_4', receiptUrl: 'http://insecure', refunds: [{ amount: 1000, status: 'succeeded' }, { amount: 500, status: 'requested' }, { amount: 'x', status: 'succeeded' }] }), { nonsense: true }] });
    }) as never,
  });
  const lines = await read('u1');
  assert.deepEqual(seen, [{ url: 'http://billing/internal/payments?user=u1&limit=50', auth: 'Bearer t0k' }]);
  assert.deepEqual(lines, [
    { id: 'don_1', createdAt: '2026-12-17T01:02:03.000Z', amount: 5000, status: 'paid', refunded: 0, receiptUrl: 'https://receipt.example/1' },
    { id: 'don_4', createdAt: '2026-12-17T01:02:03.000Z', amount: 5000, status: 'paid', refunded: 1000, receiptUrl: null },
  ]);
});

test('the reader gives null on a refusal, bad data and a network error', async () => {
  for (const fetch of [async () => json({}, 503), async () => json({ payments: 'x' }), async () => new Response('nope'), async () => Promise.reject(new Error('down'))]) {
    assert.equal(await createPaymentsReader({ url: 'u', token: 't', fetch: fetch as never })('u1'), null);
  }
  assert.deepEqual(await createPaymentsReader({ url: 'u', token: 't', fetch: (async () => json({ payments: [] })) as never })('u1'), []);
});

const view = (payments?: PaymentLine[] | null, donateUrl?: string) => accountPage({ name: 'G', email: 'g@example.net', role: 'user', plan: 'donor' }, { linked: [], payments, ...(donateUrl ? { donateUrl } : {}) });
const LINE: PaymentLine = { id: 'don_1', createdAt: '2026-12-17T01:02:03.000Z', amount: 5000, status: 'paid', refunded: 0, receiptUrl: 'https://receipt.example/1' };

test('the section shows the plan, each paid donation with its receipt and refund, and says why there is nothing', () => {
  const page = view([LINE, { ...LINE, id: 'don_2', amount: 3000, refunded: 3000, receiptUrl: null }, { ...LINE, id: 'don_3', status: 'pending' }], 'https://billing.example/donate');
  assert.match(page, /<span class="badge">donor<\/span>/);
  assert.match(page, /Donation 5,000 KRW<\/span><span class="meta"><time datetime="2026-12-17T01:02:03.000Z">2026-12-17<\/time> · Paid<\/span><\/span><a class="small" href="https:\/\/receipt\.example\/1" rel="noopener noreferrer">Receipt<\/a>/);
  assert.match(page, /Donation 3,000 KRW[\s\S]*· Paid · refunded 3,000 KRW/);
  assert.doesNotMatch(page, /Donation[^<]*<\/span><span class="meta"><time[^>]*>[^<]*<\/time> · Not completed/, 'an unfinished payment is not listed');
  assert.match(page, /<a href="https:\/\/billing\.example\/donate">Make a donation<\/a>/);
  assert.match(view([], 'https://billing.example/donate'), /You have not made a payment yet/);
  assert.match(view(null), /cannot be shown right now/);
  assert.match(view(), /Payments will appear here when paid plans exist/);
  assert.doesNotMatch(view([], 'javascript:alert(1)'), /javascript:/);
});

test('the section names whom to ask for a refund, and never refund rules the terms do not have (#167)', () => {
  const section = (contactEmail?: string | null) => accountPage({ name: 'G', email: 'g@example.net', role: 'user' }, { linked: [], payments: [LINE], ...(contactEmail === undefined ? {} : { contactEmail }) });
  assert.match(section('help@example.com'), /never sees your card number\. To ask for a refund, write to <a href="mailto:help@example\.com">help@example\.com<\/a>\./);
  for (const html of [section('help@example.com'), section(null), section()]) assert.doesNotMatch(html, /follow the terms/);
  assert.doesNotMatch(section(null), /ask for a refund/, 'no address, no sentence');
});

test('the account page and the export read payments for the signed-in user only', async () => {
  const config: AuthConfig = { baseURL: BASE_URL, rootDomain: 'daysofme.com', secret: 'test-secret-that-is-long-enough-for-better-auth-0123456789', allowedEmails: ['owner@example.com'], mode: 'open', github: { clientId: 'a', clientSecret: 'b' }, google: { clientId: 'c', clientSecret: 'd' }, production: false };
  const db: Record<string, unknown[]> = { user: [], session: [], account: [], verification: [], passkey: [], rateLimit: [], consent: [] };
  const auth = createAuth(config, memoryAdapter(db), async () => db.user!.length, () => {});
  const asked: string[] = [];
  const payments = async (userId: string) => (asked.push(userId), [LINE]);
  const { server, base } = await listen(createApp(auth, { baseURL: BASE_URL, rootDomain: config.rootDomain, ping: async () => {}, payments, donateUrl: 'https://billing.example/donate', legal: { operator: null, officerName: null, contactEmail: 'help@example.com' } }));
  try {
    const cookie = sessionCookie(await signInWithGitHub(base, { id: 3, email: 'guest@example.net' }, { ip: '203.0.113.9', userAgent: 'Mozilla/5.0' }));
    const userId = ((await (await fetch(`${base}/api/auth/get-session`, { headers: { cookie, 'x-real-ip': '203.0.113.200' } })).json()) as { user: { id: string } }).user.id;
    const page = await (await fetch(`${base}/account`, { headers: { cookie } })).text();
    assert.match(page, /Donation 5,000 KRW/);
    assert.match(page, /Make a donation/);
    assert.match(page, /mailto:help@example\.com/);
    const exported = (await (await fetch(`${base}/account/export`, { headers: { cookie } })).json()) as { payments: { id: string; amount: number; currency: string }[] };
    assert.deepEqual(exported.payments.map((p) => [p.id, p.amount, p.currency]), [['don_1', 5000, 'KRW']]);
    assert.ok(!JSON.stringify(exported.payments).includes('receipt.example'), 'the export has no receipt links');
    assert.deepEqual(asked, [userId, userId]);
    assert.equal((await fetch(`${base}/account`, { redirect: 'manual' })).status, 303);
    assert.equal(asked.length, 2, 'nothing is read without a session');
  } finally {
    server.close();
  }
});
