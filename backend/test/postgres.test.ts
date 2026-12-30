// The sign-in on a real PostgreSQL (#199). The other tests use Better Auth's in-memory adapter, so a change in its migration
// or its queries would otherwise meet a real database first in production. It needs TEST_DATABASE_URL, a server where it may
// create a database of its own:
//   TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5432/postgres npm test
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test, { after, before } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import pg from 'pg';
import { createApp } from '../src/app.js';
import { type Auth, type AuthConfig, createAuth } from '../src/auth.js';
import { CONSENT_VERSION } from '../src/consent.js';
import { createPool } from '../src/db.js';
import { pgSeenStore, pruneSeen, SEEN_LAST_SQL } from '../src/new-device.js';
import { pruneExpired } from '../src/retention.js';
import { BASE_URL, sessionCookie, signInWithGitHub } from './github.js';
import { listen } from './listen.js';

const url = process.env.TEST_DATABASE_URL;
const options = { skip: url ? false : 'TEST_DATABASE_URL is not set' };

const config: AuthConfig = {
  baseURL: BASE_URL,
  rootDomain: 'daysofme.com',
  secret: 'test-secret-that-is-long-enough-for-better-auth-0123456789',
  allowedEmails: ['owner@example.com'],
  github: { clientId: 'gh-id', clientSecret: 'gh-secret' },
  google: { clientId: 'go-id', clientSecret: 'go-secret' },
  production: false,
};
const LAPTOP = { ip: '203.0.113.7', userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0' };
const database = `auth_test_${process.pid}`;
let pool: pg.Pool;

/** Runs one statement on the server given by TEST_DATABASE_URL, outside the database of the tests. */
async function onServer(sql: string) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    await client.query(sql);
  } finally {
    await client.end();
  }
}

/** src/migrate.ts as a process of its own, as the container runs it before the server starts. */
const migrate = async (databaseUrl: string) => {
  const env = { ...process.env, DATABASE_URL: databaseUrl, BETTER_AUTH_URL: BASE_URL, ROOT_DOMAIN: config.rootDomain, BETTER_AUTH_SECRET: config.secret, ALLOWED_EMAILS: 'owner@example.com', GITHUB_CLIENT_ID: 'a', GITHUB_CLIENT_SECRET: 'b', GOOGLE_CLIENT_ID: 'c', GOOGLE_CLIENT_SECRET: 'd' };
  return (await promisify(execFile)(process.execPath, ['--import', 'tsx', fileURLToPath(new URL('../src/migrate.ts', import.meta.url))], { env, cwd: fileURLToPath(new URL('..', import.meta.url)) })).stdout;
};

const rows = async <T extends pg.QueryResultRow>(sql: string, values: unknown[] = []) => (await pool.query<T>(sql, values)).rows;

/** The service on the test database, signed out. */
async function serve(run: (base: string, auth: Auth) => Promise<void>, overrides: Partial<AuthConfig> = {}) {
  const auth = createAuth({ ...config, ...overrides }, pool, async () => (await rows<{ n: number }>('select count(*)::int as n from "user"'))[0]!.n, () => {});
  const { server, base } = await listen(createApp(auth, { baseURL: BASE_URL, rootDomain: config.rootDomain, ping: async () => void (await pool.query('select 1')) }));
  try {
    await run(base, auth);
  } finally {
    server.close();
  }
}

if (url) {
  before(async () => {
    await onServer(`create database ${database}`);
    const own = new URL(url);
    own.pathname = `/${database}`;
    // Twice: the server migrates at every start.
    assert.match(await migrate(own.href), /migrate: [1-9]\d* tables created/);
    assert.match(await migrate(own.href), /migrate: 0 tables created, 0 tables changed/);
    pool = createPool(own.href);
  });
  after(async () => {
    await pool?.end();
    await onServer(`drop database if exists ${database} with (force)`);
  });
}

test('CI does not skip these tests by accident', () => {
  // ci.yml is generated from the central registry; once it asks for a database, a missing address is a broken setup.
  const asked = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8').includes('postgres-image:');
  assert.ok(url || !process.env.CI || !asked, 'TEST_DATABASE_URL is not set in CI');
});

test('the owner signs in, the session is read, and signing out ends it', options, async () => {
  await serve(async (base) => {
    assert.equal((await fetch(`${base}/api/health`)).status, 200);
    const cookie = sessionCookie(await signInWithGitHub(base, { id: 1, email: 'owner@example.com' }, LAPTOP));
    const session = async () => (await (await fetch(`${base}/api/auth/get-session`, { headers: { cookie } })).json()) as { user: { email: string; role: string } } | null;
    const current = await session();
    assert.deepEqual([current?.user.email, current?.user.role], ['owner@example.com', 'owner']);
    assert.deepEqual(await rows('select "ipAddress", "userAgent" from session'), [{ ipAddress: LAPTOP.ip, userAgent: LAPTOP.userAgent }]);
    // The service keeps no provider token (#161).
    assert.deepEqual(await rows('select "providerId", "accessToken", "refreshToken", "idToken" from account'), [{ providerId: 'github', accessToken: null, refreshToken: null, idToken: null }]);
    assert.match(await (await fetch(`${base}/account`, { headers: { cookie } })).text(), /This device/);

    // Signing in again is the same user with a second session.
    const phone = sessionCookie(await signInWithGitHub(base, { id: 1, email: 'owner@example.com' }, { ip: '198.51.100.20', userAgent: 'phone' }));
    assert.equal((await rows('select id from "user"')).length, 1);
    assert.equal((await fetch(`${base}/api/auth/sign-out`, { method: 'POST', headers: { 'content-type': 'application/json', origin: BASE_URL, cookie }, body: '{}' })).status, 200);
    assert.equal(await session(), null);
    assert.deepEqual(await rows('select "userAgent" from session'), [{ userAgent: 'phone' }]);
    assert.equal((await fetch(`${base}/account`, { headers: { cookie: phone } })).status, 200);

    // Someone else is refused, and nothing is stored for them.
    const refused = await signInWithGitHub(base, { id: 2, email: 'stranger@example.net' }, { ...LAPTOP, ip: '203.0.113.8' });
    assert.match(refused.headers.get('location') ?? '', /error=not_allowed/);
    assert.equal((await rows('select id from "user"')).length, 1);
  });
});

test('a consent is saved whole or not at all (#154), and goes with the account', options, async () => {
  await serve(async (base) => {
    const cookie = sessionCookie(await signInWithGitHub(base, { id: 7, email: 'guest@example.net' }, { ...LAPTOP, ip: '203.0.113.17' }));
    const consent = async (body: unknown) => (await fetch(`${base}/account/consent`, { method: 'POST', headers: { 'content-type': 'application/json', origin: BASE_URL, cookie }, body: JSON.stringify(body) })).status;
    const saved = async () => (await rows<{ document: string }>('select document from consent order by document')).map((r) => r.document);
    await pool.query(`create function refuse() returns trigger language plpgsql as $$ begin raise exception 'refused by the test'; end $$`);
    await pool.query('create trigger refuse before update on "user" for each row execute function refuse()');
    assert.equal(await consent({ version: CONSENT_VERSION, sensitive: true }), 500);
    assert.deepEqual(await saved(), []);
    await pool.query('drop trigger refuse on "user"');
    assert.equal(await consent({ version: CONSENT_VERSION, sensitive: true }), 200);
    assert.deepEqual(await saved(), ['privacy', 'sensitive', 'terms']);
    assert.equal(await consent({ withdraw: true }), 200);
    assert.equal((await rows(`select 1 from consent where document = 'sensitive' and "withdrawnAt" is not null`)).length, 1);

    assert.equal((await fetch(`${base}/api/auth/delete-user`, { method: 'POST', headers: { 'content-type': 'application/json', origin: BASE_URL, cookie }, body: '{}' })).status, 200);
    assert.deepEqual(await saved(), []);
  }, { mode: 'open' });
});

test('known devices are recognized, pruned by their last use, and go with the user (#157)', options, async () => {
  await pool.query(`insert into "user" (id, name, email, "emailVerified", "createdAt", "updatedAt") values ('seen', 'S', 'seen@example.net', true, now(), now())`);
  const store = pgSeenStore(pool);
  assert.deepEqual([await store.remember('seen', 'device', 'used'), await store.remember('seen', 'device', 'used'), await store.remember('seen', 'device', 'idle')], [true, false, true]);
  // The table as it was before last_seen, with rows first seen 400 days ago.
  await pool.query('alter table sign_in_seen drop column last_seen');
  await pool.query(`update sign_in_seen set first_seen = now() - interval '400 days'`);
  await pool.query(SEEN_LAST_SQL);
  assert.equal(await store.remember('seen', 'device', 'used'), false);
  assert.equal(await pruneSeen(pool), 1);
  assert.deepEqual(await rows('select value_hash from sign_in_seen'), [{ value_hash: 'used' }]);
  await pool.query(`delete from "user" where id = 'seen'`);
  assert.deepEqual(await rows('select value_hash from sign_in_seen'), []);
});

test('the daily prune deletes expired rows only, and no user, account or open session (#155)', options, async () => {
  await serve(async (_base, auth) => {
    await pool.query('delete from session');
    await pool.query('delete from verification');
    await pool.query('delete from "rateLimit"');
    await pool.query(`insert into "user" (id, name, email, "emailVerified", "createdAt", "updatedAt") values ('kept', 'K', 'kept@example.net', true, now(), now())`);
    await pool.query(`insert into account (id, "accountId", "providerId", "userId", "createdAt", "updatedAt") values ('kept', '9', 'github', 'kept', now(), now())`);
    for (const [id, expires] of [['old', '-1 minute'], ['open', '1 minute']]) {
      await pool.query(`insert into session (id, token, "userId", "expiresAt", "createdAt", "updatedAt") values ($1, $1, 'kept', now() + $2::interval, now(), now())`, [id, expires]);
      await pool.query(`insert into verification (id, identifier, value, "expiresAt", "createdAt", "updatedAt") values ($1, $1, 'v', now() + $2::interval, now(), now())`, [id, expires]);
    }
    for (const [id, age] of [['old', 61], ['open', 59]] as const) {
      await pool.query('insert into "rateLimit" (id, key, count, "lastRequest") values ($1, $1, 1, $2)', [id, Date.now() - age * 60_000]);
    }
    // Every other table keeps its rows.
    const tables = (await rows<{ name: string }>(`select table_name as name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' and table_name not in ('session', 'verification', 'rateLimit') order by 1`)).map((t) => t.name);
    const counts = async () => Object.fromEntries(await Promise.all(tables.map(async (name) => [name, (await rows<{ n: number }>(`select count(*)::int as n from "${name}"`))[0]!.n] as const)));
    const before = await counts();
    assert.ok(before.user && before.account);

    assert.deepEqual(await pruneExpired(auth), { sessions: 1, verifications: 1, rateLimits: 1 });
    for (const table of ['session', 'verification', 'rateLimit']) assert.deepEqual(await rows(`select id from "${table}"`), [{ id: 'open' }], table);
    assert.deepEqual(await counts(), before);
    assert.deepEqual(await pruneExpired(auth), { sessions: 0, verifications: 0, rateLimits: 0 });
  });
});
