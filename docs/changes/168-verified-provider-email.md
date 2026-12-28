# Verified provider email and explicit account linking (#168)

Card: sirloinbh/shared-security#73.

| File | Change |
|---|---|
| `backend/src/auth.ts` | A new user needs `emailVerified`. Implicit account linking is off and no provider is trusted by name, so a second provider is added only from `/account`, with a verified email (different addresses stay allowed) |
| `backend/src/rules.ts` | Messages for `email_unverified` and `account_not_linked` |
| `backend/src/signin-log.ts` | Outcome `refused_unverified_email` |

Existing users are not affected: a sign-in with an already linked provider account is matched by the provider's account id, not by email.
