# Delete expired sessions and old rate-limit rows every day (#155)

Issue: https://github.com/sirloinbh/shared-auth/issues/155

## What the installed Better Auth (1.7.31) does

| Question | Answer |
|---|---|
| Are expired sessions deleted? | Only when that session's own cookie comes back. Otherwise the row, with its IP and user agent, stays |
| Expired verification rows? | Deleted while someone signs in, at intervals |
| Old rate-limit rows? | Deleted only when a row past its window is used again |
| Does `listSessions` have a cap? | Yes: 100 rows, in no order, expired ones included |
| Does an unknown path create a rate-limit row? | Yes: the limit runs before the router. `/random-x` and `/callback/zzz` each added a row in a probe |

## Changes

| File | Change |
|---|---|
| `backend/src/retention.ts` | `pruneExpired`: deletes expired `session` and `verification` rows and `rateLimit` rows not used for an hour, through Better Auth's adapter |
| `backend/src/server.ts` | Runs it on start and every 24 hours, next to the sign-in record prune |
| `backend/src/auth.ts` | `endpointPaths` (the known endpoints) and `activeSessions` (not expired, last used first) |
| `backend/src/app.ts`, `backend/src/suspension.ts` | 404 for an unknown `/api/auth` path before Better Auth; both use `activeSessions` |
| `backend/test/retention.test.ts` | The prune, the 100-row cap, unknown paths, and the paths the pages use |

## Choices

- The prune goes through the library's adapter instead of SQL, so the test deletes real rows from the in-memory database and the column names stay the library's concern.
- Paths with a parameter are not served, except the callbacks of GitHub and Google. Any other value would create a row per value.

## Effect on production data

The first start after the deploy deletes the expired rows collected so far. None of them can sign anyone in. `deploy/deploy.sh` dumps the database before each deploy, so the rows can be read from that dump; a revert of the commit stops the prune.

The owner agreed to this deletion on 2026-12-30.

`backend/test/postgres.test.ts` runs the prune on PostgreSQL 17 in CI: it deletes the expired rows, keeps the open ones, and changes the row count of no other table.
