// better-auth and its passkey plugin are released together (#165). On different versions npm installs two copies of the auth
// core, and the passkey, the emergency way in, runs on another one than the rest of the sign-in.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (file: string) => JSON.parse(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')) as Record<string, Record<string, unknown>>;

test('better-auth and the passkey plugin are on one version, with one auth core and one better-call', () => {
  const { dependencies } = read('package.json');
  assert.equal(dependencies!['@better-auth/passkey'], dependencies!['better-auth'], 'raise both packages together');
  const installed = Object.keys(read('package-lock.json').packages!);
  for (const name of ['@better-auth/core', 'better-call']) assert.deepEqual(installed.filter((path) => path.endsWith(`node_modules/${name}`)), [`node_modules/${name}`]);
});
