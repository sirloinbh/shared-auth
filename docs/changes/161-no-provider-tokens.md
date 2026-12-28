# Do not store provider OAuth tokens (#161)

| File | Change |
|---|---|
| `backend/src/auth.ts` | The `account` create and update hooks leave out `accessToken`, `refreshToken` and `idToken` |

`backend/src/migrate.ts` clears the values stored before that (`backend/src/provider-tokens.ts`). This changes existing rows.
