# Limit requests to the account pages and avatar route (#174)

Card: sirloinbh/shared-security#79.

| File | Change |
|---|---|
| `backend/src/request-limits.ts` (new), `backend/src/app.ts` | Per-IP limits on the account pages, avatars and public pages, and a per-user limit on saving the consent choice |
| `backend/src/app.ts` | The withdrawal reads only the open consent records |

The limits are in the README under "Request limits".
