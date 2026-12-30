# Keep regular devices known by pruning on their last use (#157)

Issue: https://github.com/sirloinbh/shared-auth/issues/157

`sign_in_seen` was pruned 12 months after the first use of an IP or device, and a repeat sign-in did not refresh the row. A device used every week was forgotten after a year and then raised a false new-device alert.

| File | Change |
|---|---|
| `backend/src/new-device.ts` | A `last_seen` column; every sign-in refreshes it, the first sighting comes from the `returning` clause, and the prune uses it; `SEEN_LAST_SQL` adds the column to an existing table and fills it from `first_seen` |
| `backend/src/migrate.ts` | Runs `SEEN_LAST_SQL` |
| `backend/test/new-device.test.ts` | A device used weekly for 14 months stays known without an alert; an idle one is forgotten |
| `README.md` | "New sign-in alert" |

This replaces the note of `138-sign-in-seen-cleanup.md` that rows are deleted 365 days after the first use: it is now 365 days after the last use.

## Effect on existing rows

- No row is deleted that the old rule would have kept: `last_seen` is never earlier than `first_seen`.
- The migration writes one new column in every row of `sign_in_seen`, once. No other column or table changes.
- Backup: `deploy/deploy.sh` dumps the database before each deploy (label `predeploy`), besides the nightly dump.
- Rollback: the previous version works with the new column, because it has a default. To remove it: `alter table sign_in_seen drop column last_seen`.

## Verification

- A throwaway PostgreSQL 17 with a table of the old shape: the migration ran twice, `first_seen` was unchanged and `last_seen` equal to it; a known device was not new, a new one was new once; the prune deleted only the idle row; the previous version's insert still worked.
