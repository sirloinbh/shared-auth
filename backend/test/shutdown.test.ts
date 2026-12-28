import assert from 'node:assert/strict';
import test from 'node:test';
import { createEventSender } from '../src/security-events.js';
import { closeGracefully, drainEvents } from '../src/shutdown.js';
import { listen } from './listen.js';

test('closes the server after an idle keep-alive connection and then the pool', async () => {
  const { server, base } = await listen((_req, res) => res.end('ok'));
  assert.equal(await (await fetch(base)).text(), 'ok'); // leaves an idle keep-alive socket open
  const order: string[] = [];
  const started = Date.now();
  await closeGracefully(server, async () => void order.push('pool'));
  order.push('done');
  assert.deepEqual(order, ['pool', 'done']);
  assert.equal(server.listening, false);
  assert.ok(Date.now() - started < 1000, 'idle connections must not delay the shutdown');
});

test('lets an open request finish before closing', async () => {
  const { server, base } = await listen((_req, res) => setTimeout(() => res.end('late'), 200));
  const pending = fetch(base).then((r) => r.text());
  await new Promise((r) => setTimeout(r, 50));
  let poolClosed = false;
  await closeGracefully(server, async () => void (poolClosed = true));
  assert.equal(await pending, 'late');
  assert.equal(poolClosed, true);
});

test('drops a request that outlives the grace period', async () => {
  const { server, base } = await listen(() => {}); // never answers
  const pending = fetch(base).then(
    () => 'answered',
    () => 'dropped',
  );
  await new Promise((r) => setTimeout(r, 50));
  const started = Date.now();
  await closeGracefully(server, async () => {}, 100);
  assert.ok(Date.now() - started < 1000);
  assert.equal(await pending, 'dropped');
});

test('a shutdown waits for running alerts and queued events', async () => {
  const sent: string[] = [];
  const sender = createEventSender({ url: 'http://x/events', token: 't', fetch: async (_url, init) => (await new Promise((r) => setTimeout(r, 20)), sent.push((JSON.parse(String(init!.body)) as { type: string }).type), new Response('{}', { status: 201 })) });
  const alerts = new Set<Promise<unknown>>();
  const alert: Promise<unknown> = new Promise((r) => setTimeout(r, 50)).then(() => sender({ type: 'sign_in.new_device' })).finally(() => alerts.delete(alert));
  alerts.add(alert);
  sender({ type: 'sign_in.success' });
  const lines: string[] = [];
  await drainEvents({ alerts, sender, log: (l) => lines.push(l) });
  assert.deepEqual(sent, ['sign_in.success', 'sign_in.new_device']);
  assert.deepEqual(lines, []);
});

test('a receiver that does not answer holds a shutdown only for the limit, and what is left is logged', async () => {
  const sender = createEventSender({ url: 'http://x/events', token: 't', fetch: () => new Promise<Response>(() => {}) });
  sender({ type: 'sign_in.success' });
  sender({ type: 'sign_up' });
  const lines: string[] = [];
  await drainEvents({ alerts: new Set(), sender, timeoutMs: 50, log: (l) => lines.push(l) });
  assert.match(lines[0]!, /"event":"shutdown_events_left","events":2/);
});
