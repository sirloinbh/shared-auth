# Consent gate on every sign-in and private session check (#170)

Card: sirloinbh/shared-security#76.

| File | Change |
|---|---|
| `backend/src/pages.ts` | Provider and passkey sign-ins return to `/sign-in?returnTo=...`, which runs the consent and owner-only checks before the app opens |
| `backend/src/app.ts` | The session gate applies only to requests without `X-Real-IP` (the private network). Public requests go straight to Better Auth and its rate limit. A check without an app name gets the consent check and writes `session_check_without_app` |
| `backend/src/apps.ts` | Display names for the `ai` and `billing` services, kept apart from the app list that is compared with the registry |

The owner needs no consent record, so the owner's sign-in and sessions behave as before.
Follow-up: shared-ai and shared-billing send `X-Sirloinbh-App` and handle `403 consent_required`. Either order of deployment works.
