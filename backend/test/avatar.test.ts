import assert from 'node:assert/strict';
import test from 'node:test';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { checkAvatar, MAX_AVATAR_BYTES, memoryAvatarStore } from '../src/avatar.js';
import { createApp } from '../src/app.js';
import { type AuthConfig, createAuth } from '../src/auth.js';
import { CONTENT_SECURITY_POLICY } from '../src/app.js';
import { BASE_URL, sessionCookie, signInWithGitHub } from './github.js';
import { listen } from './listen.js';

const png = (width = 8, height = 8, extra = 0) => {
  const head = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(head);
  head.writeUInt32BE(13, 8);
  head.write('IHDR', 12, 'latin1');
  head.writeUInt32BE(width, 16);
  head.writeUInt32BE(height, 20);
  return Buffer.concat([head, Buffer.alloc(extra)]);
};
const jpeg = (width = 8, height = 8) => {
  const sof = Buffer.alloc(19);
  sof[0] = 0xff;
  sof[1] = 0xc0;
  sof.writeUInt16BE(17, 2);
  sof[4] = 8;
  sof.writeUInt16BE(height, 5);
  sof.writeUInt16BE(width, 7);
  return Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00]), sof, Buffer.from([0xff, 0xd9])]);
};

test('only a PNG or JPEG within the size and pixel limits is accepted, judged by its bytes', () => {
  assert.deepEqual(checkAvatar(png()), { contentType: 'image/png' });
  assert.deepEqual(checkAvatar(jpeg()), { contentType: 'image/jpeg' });
  assert.match((checkAvatar(Buffer.alloc(0)) as { problem: string }).problem, /Choose an image/);
  assert.match((checkAvatar(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')) as { problem: string }).problem, /PNG or JPEG/);
  assert.match((checkAvatar(Buffer.from('GIF89a......................')) as { problem: string }).problem, /PNG or JPEG/);
  assert.match((checkAvatar(png(8, 8, MAX_AVATAR_BYTES)) as { problem: string }).problem, /larger than 1 MB/);
  assert.match((checkAvatar(png(5000, 10)) as { problem: string }).problem, /pixels/);
  assert.match((checkAvatar(jpeg(10, 5000)) as { problem: string }).problem, /pixels/);
  assert.match((checkAvatar(png(0, 0)) as { problem: string }).problem, /damaged/);
  assert.match((checkAvatar(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00])) as { problem: string }).problem, /damaged/);
});

const config: AuthConfig = { baseURL: BASE_URL, rootDomain: 'daysofme.com', secret: 'test-secret-that-is-long-enough-for-better-auth-0123456789', allowedEmails: ['owner@example.com'], mode: 'open', github: { clientId: 'gh-id', clientSecret: 'gh-secret' }, google: { clientId: 'go-id', clientSecret: 'go-secret' }, production: false };
const CLIENT = { ip: '203.0.113.9', userAgent: 'test' };

test('upload, serve with a fixed type and the strict policy, replace, and remove', async () => {
  const db: Record<string, unknown[]> = { user: [], session: [], account: [], verification: [], passkey: [], rateLimit: [], consent: [] };
  const auth = createAuth(config, memoryAdapter(db), async () => db.user!.length, () => {});
  const { server, base } = await listen(createApp(auth, { baseURL: BASE_URL, rootDomain: config.rootDomain, ping: async () => {}, avatars: memoryAvatarStore() }));
  try {
    const cookie = sessionCookie(await signInWithGitHub(base, { id: 7, email: 'guest@example.net' }, CLIENT));
    const user = db.user![0] as { id: string; image?: string };
    const post = (body: Buffer, { origin = BASE_URL, c = cookie as string | null, type = 'image/png' } = {}) =>
      fetch(`${base}/account/avatar`, { method: 'POST', headers: { ...(origin ? { origin } : {}), ...(c ? { cookie: c } : {}), 'content-type': type }, body });

    assert.equal((await post(png(), { c: null })).status, 401);
    assert.equal((await post(png(), { origin: 'https://evil.example' })).status, 403);
    assert.equal((await post(Buffer.from("<svg/>"), { type: "image/svg+xml" })).status, 400);
    assert.equal((await post(png(8, 8, MAX_AVATAR_BYTES + 10))).status, 413);
    assert.equal(user.image === undefined || !String(user.image).includes('/avatars/'), true, 'a refused upload changes nothing');

    assert.equal((await post(png(), { type: 'text/html' })).status, 200, 'the stored type comes from the bytes, not the request');
    assert.match(String(user.image), new RegExp(`/avatars/${user.id}\\?v=\\d+$`));
    const shown = await fetch(`${base}/avatars/${user.id}?v=1`);
    assert.equal(shown.status, 200);
    assert.equal(shown.headers.get('content-type'), 'image/png');
    assert.equal(shown.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(shown.headers.get('content-security-policy'), CONTENT_SECURITY_POLICY);
    assert.equal(shown.headers.get('cross-origin-resource-policy'), 'cross-origin');
    assert.deepEqual(Buffer.from(await shown.arrayBuffer()), png());

    assert.equal((await post(jpeg())).status, 200);
    assert.equal((await fetch(`${base}/avatars/${user.id}`)).headers.get('content-type'), 'image/jpeg');
    assert.equal((await fetch(`${base}/avatars/nobody`)).status, 404);
    assert.equal((await fetch(`${base}/avatars/${encodeURIComponent('../x')}`)).status, 404);

    const remove = await fetch(`${base}/account/profile`, { method: 'POST', headers: { origin: BASE_URL, cookie, 'content-type': 'application/json' }, body: JSON.stringify({ removeImage: true }) });
    assert.equal(remove.status, 200);
    assert.equal((await fetch(`${base}/avatars/${user.id}`)).status, 404);
    assert.ok(!user.image);
  } finally {
    server.close();
  }
});
