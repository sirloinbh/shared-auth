# Do not store provider OAuth tokens (#161)

| File | Change |
|---|---|
| `backend/src/auth.ts` | The `account` create and update hooks leave out `accessToken`, `refreshToken` and `idToken` |

Values already in the table are cleared by a separate change, which needs the owner's OK.
