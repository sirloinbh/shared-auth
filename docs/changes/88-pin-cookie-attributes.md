# #88 Pin the session cookie attributes and test them

The ASVS review (project-standards#1408) read Better Auth 1.7.15 and found that `HttpOnly` and `SameSite=Lax` are its defaults, but this repo set neither.

| File | Change |
|---|---|
| `backend/src/auth.ts` | `advanced.defaultCookieAttributes: { httpOnly: true, sameSite: 'lax' }` |
| `backend/test/app.test.ts` | The cookie has `HttpOnly`, `SameSite=lax`, path `/`; `Secure` and the root domain only in production |

Tests: `npm run typecheck` and `npm test` in `backend/`.
