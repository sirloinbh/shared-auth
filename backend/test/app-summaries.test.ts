import assert from 'node:assert/strict';
import test from 'node:test';
import { createSummaryReader, parseSummaryApps } from '../src/app-summaries.js';
import { accountPage } from '../src/pages.js';

const SUMMARY = { app: 'study-log', generatedAt: '2026-12-15T00:00:00.000Z', total: 120, lastActivityAt: '2026-12-14T09:30:00.000Z', tables: [] };

test('ME_SUMMARY_APPS keeps well formed entries and ignores the rest', () => {
  assert.deepEqual(parseSummaryApps(undefined), {});
  assert.deepEqual(parseSummaryApps('not json'), {});
  assert.deepEqual(parseSummaryApps('[1]'), {});
  assert.deepEqual(parseSummaryApps(JSON.stringify({ 'study-log': { url: 'http://study-log-api:3102/', token: 't1' }, 'Bad Name': { url: 'http://x', token: 't' }, 'no-token': { url: 'http://x', token: '' }, 'no-url': { url: 'ftp://x', token: 't' } })), { 'study-log': { url: 'http://study-log-api:3102', token: 't1' } });
});

test('the reader asks every app at once with its own token and skips apps that fail', async () => {
  const calls: Array<{ url: string; auth: string | undefined }> = [];
  const fetch = async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), auth: (init?.headers as Record<string, string>)['authorization'] });
    const u = String(url);
    if (u.startsWith('http://a-api')) return new Response(JSON.stringify(SUMMARY));
    if (u.startsWith('http://b-api')) return new Response('nope', { status: 401 });
    if (u.startsWith('http://c-api')) return new Response(JSON.stringify({ total: 'many' }));
    if (u.startsWith('http://d-api')) return new Response(JSON.stringify({ total: 0, lastActivityAt: 'yesterday' }));
    throw new Error('down');
  };
  const read = createSummaryReader({
    apps: { a: { url: 'http://a-api:1', token: 'ta' }, b: { url: 'http://b-api:1', token: 'tb' }, c: { url: 'http://c-api:1', token: 'tc' }, d: { url: 'http://d-api:1', token: 'td' }, e: { url: 'http://e-api:1', token: 'te' } },
    fetch: fetch as typeof globalThis.fetch,
  });
  assert.deepEqual(await read('user/1'), [
    { app: 'a', total: 120, lastActivityAt: '2026-12-14T09:30:00.000Z' },
    { app: 'd', total: 0, lastActivityAt: null },
  ]);
  assert.equal(calls.length, 5);
  assert.deepEqual(calls.find((c) => c.url.startsWith('http://a-api')), { url: 'http://a-api:1/internal/users/user%2F1/summary', auth: 'Bearer ta' });
});

test('a slow app is dropped after the timeout without holding the others', async () => {
  const slow = (_url: string | URL | Request, init?: RequestInit) => new Promise<Response>((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('aborted'))));
  const read = createSummaryReader({ apps: { a: { url: 'http://a-api:1', token: 't' } }, fetch: slow as typeof globalThis.fetch, timeoutMs: 20 });
  assert.deepEqual(await read('u'), []);
});

test('the section lists the apps that answered with counts and dates, never content', () => {
  const view = (appUsage?: Parameters<typeof accountPage>[1]['appUsage']) => accountPage({ name: 'G', email: 'g@example.net', role: 'user' }, { linked: [], appUsage, rootDomain: 'daysofme.com' });
  const page = view([{ app: 'study-log', total: 120, lastActivityAt: '2026-12-14T09:30:00.000Z' }, { app: 'cert-manager', total: 1, lastActivityAt: null }]);
  assert.match(page, /Study Log<\/span><span class="meta">120 records · last change <time datetime="2026-12-14T09:30:00.000Z">2026-12-14<\/time><\/span><\/span><a class="small" href="https:\/\/study-log\.daysofme\.com">Open<\/a>/);
  assert.match(page, /Cert Manager<\/span><span class="meta">1 record · no recent change/);
  assert.match(view([]), /No app has reported data for you yet/);
  assert.match(view(), /will be listed here/);
});
