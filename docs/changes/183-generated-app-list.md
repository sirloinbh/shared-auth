# Read the app list from the generated file (#183)

| File | Change |
|---|---|
| `backend/src/apps.ts` | The hand table is gone; `APPS` comes from `apps.generated.ts` (project-standards#1816) |
| `README.md` | Says where the list comes from |

Before the change both lists had the same 13 entries with the same name, mode and `sensitive` flag, so no app's access
changes. An app that is not listed is still open and not sensitive.

Verified: `npm run typecheck` and `npm test` in `backend/`.
