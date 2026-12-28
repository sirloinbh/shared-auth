import assert from 'node:assert/strict';
import test from 'node:test';
import { stripStoredAvatars } from '../src/avatar-rewrite.js';

test('stored images are rewritten without metadata, once', async () => {
  // SOI, a comment, EOI.
  const rows = new Map([
    ['u1', { content_type: 'image/jpeg', data: Buffer.from('ffd8fffe00044142ffd9', 'hex') }],
    ['u2', { content_type: 'image/jpeg', data: Buffer.from('ffd8ffe1ffff00', 'hex') }],
  ]);
  const pool = {
    query: async (sql: string, args: unknown[] = []) => {
      const id = args[0] as string;
      if (sql.startsWith('update')) rows.get(id)!.data = args[1] as Buffer;
      return { rows: sql.startsWith('select user_id') ? [...rows.keys()].map((user_id) => ({ user_id })) : [rows.get(id)] };
    },
  } as never;
  assert.deepEqual(await stripStoredAvatars(pool), { rewritten: 1, unreadable: 1 });
  assert.equal(rows.get('u1')!.data.toString('hex'), 'ffd8ffd9');
  assert.deepEqual(await stripStoredAvatars(pool), { rewritten: 0, unreadable: 1 });
});
