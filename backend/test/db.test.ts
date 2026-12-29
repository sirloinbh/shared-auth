import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import type pg from 'pg';
import { createPool } from '../src/db.js';

const setup = (url = 'postgres://auth:hunter2@127.0.0.1:1/auth') => {
  const lines: string[] = [];
  return { lines, pool: createPool(url, (line) => lines.push(line)) };
};

test('an error on the pool is logged as one JSON line and does not throw', async () => {
  const { pool, lines } = setup();
  // Without a listener emit() throws, which is what ended the process.
  pool.emit('error', Object.assign(new Error('terminating connection due to administrator command'), { code: '57P01' }), {} as pg.PoolClient);
  assert.equal(lines.length, 1);
  const { time, ...line } = JSON.parse(lines[0]!) as Record<string, unknown>;
  assert.ok(time);
  assert.deepEqual(line, { level: 'error', event: 'db_connection_failed', message: 'Database connection failed', error: 'terminating connection due to administrator command', code: '57P01' });
  await pool.end();
});

test('a connected client has its own listener, and an idle client that reports on both is logged once', async () => {
  const { pool, lines } = setup();
  const client = new EventEmitter();
  pool.emit('connect', client as unknown as pg.PoolClient);
  client.emit('error', new Error('checked out'));
  assert.equal(lines.length, 1);
  const err = new Error('idle');
  client.emit('error', err);
  pool.emit('error', err, client as unknown as pg.PoolClient);
  assert.equal(lines.length, 2);
  await pool.end();
});

test('the pool has a connection timeout and a statement timeout', async () => {
  const { pool } = setup();
  assert.equal(pool.options.connectionTimeoutMillis, 5_000);
  assert.equal(pool.options.statement_timeout, 10_000);
  await pool.end();
});

test('a refused connection rejects each query, and the pool keeps trying', async () => {
  // A port that was just free, so nothing answers on it.
  const server = createServer().listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  const { pool, lines } = setup(`postgres://auth:hunter2@127.0.0.1:${port}/auth`);
  await assert.rejects(pool.query('select 1'));
  await assert.rejects(pool.query('select 1'));
  assert.ok(!lines.join('\n').includes('hunter2'));
  await pool.end();
});
