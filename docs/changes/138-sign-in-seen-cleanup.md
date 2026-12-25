# Delete sign_in_seen rows with the account and after 12 months (#138)

`sign_in_seen` (hashed IP and device per user) was never deleted from, though the privacy policy says security records last 12 months and are removed with the account.

| File | Change |
|---|---|
| `backend/src/new-device.ts` | `user_id` now references `"user" (id) on delete cascade`; `SEEN_FK_SQL` removes orphan rows and adds the key to an existing table; `pruneSeen` deletes rows older than 365 days |
| `backend/src/migrate.ts` | Runs `SEEN_FK_SQL` and `pruneSeen` on each migration |
| `backend/src/server.ts` | Prunes on start and every 24 hours |
| `backend/test/new-device.test.ts` | Covers the SQL and the prune call |

Not done: an HMAC with `BETTER_AUTH_SECRET` instead of the plain hash. It would change every stored hash, so each user's next sign-in would raise a new-device alert. Left as a follow-up.
