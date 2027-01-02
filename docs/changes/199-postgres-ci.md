# Test the migration and the sign-in tables on PostgreSQL (#199)

Issue: https://github.com/sirloinbh/shared-auth/issues/199

All tests used the in-memory adapter, so a Better Auth update, which Dependabot merges by itself, met a real database first in production.

| File | Change |
|---|---|
| `backend/test/postgres.test.ts` | Runs `src/migrate.ts` twice in a database of its own, then a sign-in, a session read, a sign-out, a refusal, the consent transaction and the known devices |
| `backend/test/migrate-ci.mjs`, `backend/package.json` | `npm run migrate:ci`, which the central CI calls twice |
| `README.md` | "Local run and tests" |

## Order

1. This change. CI has no database yet, so the database tests are skipped there.
2. project-standards: `"ci": { "postgres": true, "migration": true }` for shared-auth in `registry/projects.json`. The sync then changes `ci.yml` here, and from that moment a missing `TEST_DATABASE_URL` fails the tests in CI.

It must be this order, because the sync PR runs `migrate:ci`, and `ci.yml` is a managed file.

## Verification

- A throwaway PostgreSQL 17: the database tests passed and left no database behind; `migrate:ci` ran twice (7 tables created, then 0).
