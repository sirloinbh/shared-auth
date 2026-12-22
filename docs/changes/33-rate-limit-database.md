# #33 Keep the sign-in rate limit counts across restarts

Issue: https://github.com/sirloinbh/shared-auth/issues/33 (card: sirloinbh/shared-security#33)

## Purpose

Better Auth counted `/sign-in/*`, `/callback/*` and `/passkey/*` attempts in process memory, so a restart or deploy reset an attacker's count.

## Changes

- `backend/src/auth.ts`: `rateLimit.storage` is `database`. Better Auth keeps one row per IP and path in the `rateLimit` table; `dist/migrate.js` creates it on the next start (Better Auth's own migration, no manual SQL). Keys stay on `X-Real-IP` set by nginx.
- `backend/src/app.ts`: a 429 from `/api/auth/*` is sent as a `rate_limited` security event (IP, user agent, path; no query string or body).
- Tests: every test database has a `rateLimit` model; a new test boots a second app on the same database and expects the 11th sign-in start to still answer 429 and one `rate_limited` event.
- `README.md`: the "Request limits" section.

## Verification

- `npm run typecheck`, `npm test`: 129 passed, 0 failed.
- Mutation check: with `storage: 'memory'` the new test fails (no rows in the database).
- Not run: a real restart on the server.

## Check before merging

- Deploy runs `migrate` before start, which adds one table (`rateLimit`); no existing rows change. Rollback: revert the commit; the extra table is harmless.
