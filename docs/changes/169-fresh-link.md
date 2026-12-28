# Require a recent sign-in to link a provider (#169)

Card: sirloinbh/shared-security#74.

| File | Change |
|---|---|
| `backend/src/auth.ts` | A before hook refuses `/link-social` with `SESSION_NOT_FRESH` when the session is older than `freshAge` (a day) |
| `backend/src/app.ts`, `backend/src/pages.ts` | An older session sees "Sign in again to link" and "Sign in again to delete your account" instead of the buttons; the page script words `SESSION_NOT_FRESH` and `SESSION_EXPIRED` |
| `backend/test/account.test.ts`, `backend/test/open-signup.test.ts` | Stale-session tests for `link-social` and `delete-user` |

Signing in is not affected.
