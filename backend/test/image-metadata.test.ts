import assert from 'node:assert/strict';
import test from 'node:test';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { createApp } from '../src/app.js';
import { type AuthConfig, createAuth } from '../src/auth.js';
import { memoryAvatarStore } from '../src/avatar.js';
import { stripMetadata } from '../src/image-metadata.js';
import { BASE_URL, sessionCookie, signInWithGitHub } from './github.js';
import { listen } from './listen.js';

const config: AuthConfig = { baseURL: BASE_URL, rootDomain: 'daysofme.com', secret: 'test-secret-that-is-long-enough-for-better-auth-0123456789', allowedEmails: ['owner@example.com'], mode: 'open', github: { clientId: 'gh-id', clientSecret: 'gh-secret' }, google: { clientId: 'go-id', clientSecret: 'go-secret' }, production: false };

const segment = (marker: number, payload: Buffer | string) => {
  const body = Buffer.from(payload);
  const head = Buffer.from([0xff, marker, 0, 0]);
  head.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([head, body]);
};
/** A little-endian EXIF block with an orientation entry and a GPS text after it. */
const exif = (orientation: number) => {
  const tiff = Buffer.alloc(26);
  tiff.write('II', 0, 'latin1');
  tiff.writeUInt16LE(42, 2);
  tiff.writeUInt32LE(8, 4);
  tiff.writeUInt16LE(1, 8);
  tiff.writeUInt16LE(0x0112, 10);
  tiff.writeUInt16LE(3, 12);
  tiff.writeUInt32LE(1, 14);
  tiff.writeUInt16LE(orientation, 18);
  return segment(0xe1, Buffer.concat([Buffer.from('Exif\0\0'), tiff, Buffer.from('GPS-SECRET')]));
};
const SOI = Buffer.from([0xff, 0xd8]);
const EOI = Buffer.from([0xff, 0xd9]);
const jfif = segment(0xe0, 'JFIF\0\x01\x02');
const icc = segment(0xe2, 'ICC_PROFILE\0profile');
const frame = segment(0xc0, Buffer.from([8, 0, 8, 0, 8, 1, 1, 0x11, 0]));
// A scan whose data holds a stuffed ff and a restart marker.
const scan = Buffer.concat([segment(0xda, Buffer.from([1, 1, 0, 0, 63, 0])), Buffer.from([0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56])]);
const photo = (orientation: number) => Buffer.concat([SOI, jfif, exif(orientation), icc, segment(0xe1, 'http://ns.adobe.com/xap/1.0/\0XMP-SECRET'), segment(0xfe, 'COMMENT-SECRET'), frame, scan, EOI, SOI, exif(1), EOI]);

const chunk = (type: string, body: string) => {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(body.length, 0);
  head.write(type, 4, 'latin1');
  return Buffer.concat([head, Buffer.from(body, 'latin1'), Buffer.alloc(4)]);
};
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const ihdr = chunk('IHDR', '\0\0\0\x08\0\0\0\x08\x08\x02\0\0\0');

test('a JPEG loses its EXIF, XMP, comment and appended data, and keeps what is needed to show it', () => {
  assert.deepEqual(stripMetadata('image/jpeg', photo(1)), Buffer.concat([SOI, jfif, icc, frame, scan, EOI]));
  const turned = stripMetadata('image/jpeg', photo(6))!;
  assert.ok(!turned.includes('SECRET'));
  // Only the orientation is written back.
  assert.equal(turned.subarray(2, 38).toString('hex'), 'ffe100224578696600004d4d002a00000008000101120003000000010006000000000000');
  assert.deepEqual(stripMetadata('image/jpeg', turned), turned, 'a second run changes nothing');
});

test('a PNG loses its text, EXIF and time chunks', () => {
  const image = chunk('IDAT', 'pixels');
  const end = chunk('IEND', '');
  const file = Buffer.concat([PNG, ihdr, chunk('tEXt', 'SECRET'), chunk('eXIf', 'SECRET'), image, chunk('iTXt', 'SECRET'), chunk('zTXt', 'SECRET'), chunk('tIME', 'SECRET'), end, Buffer.from('SECRET')]);
  assert.deepEqual(stripMetadata('image/png', file), Buffer.concat([PNG, ihdr, image, end]));
});

test('a file whose structure cannot be followed gives null', () => {
  assert.equal(stripMetadata('image/png', Buffer.concat([PNG, ihdr, Buffer.from('cut')])), null);
  assert.equal(stripMetadata('image/jpeg', Buffer.concat([SOI, Buffer.from([0xff, 0xe1, 0xff, 0xff, 0])])), null);
});

test('an uploaded photo is served without its metadata', async () => {
  const db: Record<string, unknown[]> = { user: [], session: [], account: [], verification: [], passkey: [], rateLimit: [], consent: [] };
  const auth = createAuth(config, memoryAdapter(db), async () => db.user!.length, () => {});
  const { server, base } = await listen(createApp(auth, { baseURL: BASE_URL, rootDomain: config.rootDomain, ping: async () => {}, avatars: memoryAvatarStore() }));
  try {
    const cookie = sessionCookie(await signInWithGitHub(base, { id: 7, email: 'guest@example.net' }, { ip: '203.0.113.9', userAgent: 'test' }));
    const res = await fetch(`${base}/account/avatar`, { method: 'POST', headers: { origin: BASE_URL, cookie, 'content-type': 'image/jpeg' }, body: photo(1) });
    assert.equal(res.status, 200);
    const shown = Buffer.from(await (await fetch(`${base}/avatars/${(db.user![0] as { id: string }).id}`)).arrayBuffer());
    assert.ok(!shown.includes('Exif') && !shown.includes('SECRET'));
  } finally {
    server.close();
  }
});
