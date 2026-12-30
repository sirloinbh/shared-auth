# Promise app data deletion only when apps receive it (#151)

Issue: https://github.com/sirloinbh/shared-auth/issues/151

The account page, the terms and the privacy policy said that deleting an account deletes the data in every app. No app has a receiver for `user.deleted`, so the promise would have been false as soon as sign-up opened.

| File | Change |
|---|---|
| `backend/src/pages.ts` | `DELETION`: two sets of texts. Without a configured receiver the pages say that only the sign-in account is deleted, and to ask the contact for the app data |
| `backend/src/app.ts`, `backend/src/server.ts` | `appsDelete` is true when `APP_EVENT_URLS` has an address; the start log warns in open mode without one |
| `backend/src/auth.ts` | A deletion that no app is told about logs `user_deleted` as a warning |
| `backend/src/consent.ts` | `CONSENT_VERSION` 2026-12-30 (the day it goes live), because the text changed. The owner is exempt from the consent gate |
| `backend/test/legal.test.ts`, `open-signup.test.ts`, `pages.test.ts` | Both sets of texts, the warnings, the new confirm question |

## Decision

The choice of the card was to make deletion reach every app or to stop promising it. The recommendation is to stop promising it now. The stored list of pending deletions with retries is #192, blocked by the receivers in the apps (project-standards#1323).

## Limits

- Until then the operator deletes app data by hand when someone asks. That needs `PRIVACY_CONTACT_EMAIL`, which was not set in production on 2026-12-29: the pages show "[not set]". Set it before sign-up opens.
