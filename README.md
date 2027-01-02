# shared-auth

One sign-in for every daysofme app ([ADR-0015](https://github.com/sirloinbh/project-standards/blob/main/docs/adr/0015-shared-sign-in.md)). It runs at `https://auth.daysofme.com` on the shared server, next to the apps.

- Sign in with GitHub or Google. `AUTH_MODE` picks who may sign up (#97, ADR-0033): `owner-only` (the default) lets only the emails in `ALLOWED_EMAILS` sign in, and they form one owner: the first sign-in creates the owner, and the other provider is linked on `/account`. `open` lets anyone with a GitHub or Google account sign up. See "Sign-up modes and roles" below.
- A passkey registered on `/account` is the emergency way in when GitHub and Google are both unavailable (#54). It is tied to `auth.daysofme.com` (the WebAuthn relying party), and a passkey sign-in still has to pass the `ALLOWED_EMAILS` check.
- `ALLOWED_EMAILS` is checked when the owner is created and again whenever a session is created, so a removed email cannot sign in again. Changing `ALLOWED_EMAILS` needs a restart (`bash deploy/deploy.sh`); on start the API deletes the open sessions of every user whose email is no longer listed, and logs how many it signed out.
- The session cookie (`__Secure-sirloinbh.session_token`) is set on `daysofme.com`, so every app subdomain receives it. Apps check it with [`@sirloinbh/auth-client`](https://github.com/sirloinbh/project-standards/tree/main/packages/auth-client) over the private Docker network `shared-auth` (`http://shared-auth-api:3110`).
- Built on [Better Auth](https://better-auth.com) 1.7.31 (pinned), Express 5, and PostgreSQL 17. Better Auth creates its own tables on start (`dist/migrate.js`).

## Pages and endpoints

| Path | What it does |
|---|---|
| `/sign-in?returnTo=<url>` | "Sign in to continue to <app>" with GitHub, Google, and passkey buttons. `returnTo` must be HTTPS on `daysofme.com` or a subdomain; the app name comes from `backend/src/apps.generated.ts` (the registry display names), and an unknown subdomain shows its host. A refused sign-in comes back here with the same `returnTo` and `error=<reason>`: `not_allowed` (email not in `ALLOWED_EMAILS`), `second_user` or `account_not_linked` (sign in with the first account, then link this one), or `email_unverified` (the provider has not verified the address) show their own message; any other code shows a fixed default, never the query text |
| `/account?returnTo=<url>` | The account center (#108). An app links here with its own address in `returnTo` (checked as on `/sign-in`), and the page then starts with a "Back to <app>" link (#158); its actions, a new sign-in and the consent page keep the address. Another site, or this service itself, is ignored. The page has a section navigation (anchor links, works at phone width, no script): Profile, Sign-in, Devices, Consents, My apps and AI usage (empty states until project-standards#1601 and #1602), Plan, and "Delete my account" for users (not the owner; a confirm, then `delete-user`). In the Sign-in and Devices sections: the signed-in owner, the linked providers, buttons to link the other one, the active sessions, and sign-out. With both providers linked, each has an "Unlink" button (Better Auth's `unlink-account`); the last provider can never be unlinked, and Better Auth refuses it too. Linking, unlinking and deleting the account need a sign-in from the last day (Better Auth's `freshAge`; `/link-social` answers `SESSION_NOT_FRESH` for an older session), so an older session sees a "sign in again" button instead. The registered passkeys are listed with "Add a passkey" and "Remove"; adding one also needs a sign-in from the last day, so an older session sees "Sign in again to add a passkey" instead of the button (removing needs no fresh session). A failed link comes back as `/account?error=<code>` and shows a fixed message. Each session shows its device (browser and system from the user agent), IP, sign-in time, and last use (in the time zone of the user's profile, which is named above the list, #160); the current one is marked "This device", and every other one has a "Sign out" button. With two or more other sessions, "Sign out other devices" ends them all. A signed-out device stays signed in to an app for up to 30 seconds, the `@sirloinbh/auth-client` cache |
| `POST /account/sessions/revoke` | Used by the session "Sign out" buttons: `{ "id": "<session id>" }`, JSON only, from this service's origin. Ends one other session of the signed-in owner, so session tokens never reach the page |
| `POST /account/avatar` | Uploads the profile image (#1649): the raw PNG or JPEG as the body, from this service's origin, checked by its first bytes and size, and stored without its metadata (#163: EXIF, XMP, text and comments; a JPEG keeps only its orientation). The image is stored in the `user_avatar` table and `image` becomes this service's `/avatars/<id>?v=<time>` URL |
| `GET /avatars/:id` | The stored profile image, public like a provider's avatar URL. The one response that is not `no-store`: `Cache-Control: public, max-age=31536000, immutable` (the `?v=` in the URL changes with each upload), `Cross-Origin-Resource-Policy: cross-origin` |
| `/assets/webauthn.js` | The browser half of the passkey flow (`@simplewebauthn/browser`, served from the installed package) |
| `/sign-out?returnTo=<url>` | Ends the session for every app |
| `/about`, `/terms`, `/privacy` | Public pages that need no sign-in (#77, #116): what daysofme is, the terms of service, and the privacy policy (items collected and why, retention, handlers, transfers abroad including the Claude API, sensitive data, rights, breach notice, and the Google data the study-log uses with how to revoke). They carry the policy version (`CONSENT_VERSION`) and name the operator, privacy officer and contact from `OPERATOR_NAME`, `PRIVACY_OFFICER_NAME` and `PRIVACY_CONTACT_EMAIL` (SSM `/sirloinbh/shared-auth/operator-name`, `privacy-officer-name`, `privacy-contact-email`); until all three are set the pages show "Draft" and `[not set]`, and the start log warns when `AUTH_MODE` is `open`. The texts are an English draft for the owner to review and translate into Korean (project-standards#1323). `/about` and `/privacy` are the application home page and privacy policy links of the Google OAuth consent screen of the GCP project `daysofme-auth`, so change them with care and keep them in step with what the apps use |
| `GET /account/export` | The signed-in user's own account data as a JSON download (profile, sign-in methods, passkey names, consent records, sessions); no token or secret. Each app adds its own export later |
| `/api/auth/*` | Better Auth (`get-session`, `sign-in/social`, `callback/github`, `callback/google`, `link-social`, `sign-out`, ...) |
| `/assets/pages.css`, `/assets/pages.js`, `/assets/forms.js`, `/assets/passkey.js` | The pages' stylesheet, button script, profile form script, and passkey button script, served as files so the pages have no inline code (`Cache-Control: no-cache`, as `/assets/webauthn.js`) |
| `/api/health` | 200 when the database answers. The `api` container's Compose healthcheck calls it, so `docker compose ps` shows `healthy` and `docker compose up -d --wait` waits for it |

## Page look

The pages use the shared design tokens of the daysofme apps, `@sirloinbh/design-tokens` **1.1.0** (sirloinbh/project-standards `packages/design-tokens/tokens.css`, ADR-0008): the same neutral colors, type sizes, corner radius, and spacing. This service has no frontend build, so `backend/src/styles.ts` holds a copy of the token values it uses, with `TOKENS_VERSION` naming the version. When the tokens change, copy the new values from `tokens.css` and raise `TOKENS_VERSION`. Every page is one centered card under the service name; the provider buttons carry the unaltered GitHub mark and Google "G" as inline SVG. Dark mode follows the system setting (`prefers-color-scheme`). The font stack starts with Pretendard, but the font files are not served here, so the pages show Pretendard only where it is installed and the system font otherwise.

Each section of `/account` with actions has its own error line, and a failed action reports there, in view (#159). A dropped connection turns the control on again with a message. `/assets/pages.js` holds the helpers for this and is loaded before `forms.js` and `passkey.js`, which use them. A save whose `data-done` address differs from the page only by its `#section` reloads the page, so the new values show.

## Security headers

Every response carries `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin`, `Cache-Control: no-store` (the assets: `no-cache`; `/avatars/:id`: see above), and this Content-Security-Policy (`CONTENT_SECURITY_POLICY` in `backend/src/app.ts`, #38):

```text
default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'
```

Only this service's own files and endpoints load. A page must not add inline `<script>`, `<style>`, `style=` or `on*=` attributes; put styles in `backend/src/styles.ts` and script in `SCRIPT` or `PASSKEY_SCRIPT` in `backend/src/pages.ts`, served under `/assets/`. After a button's request, the browser navigates to GitHub, Google, or an app, which the policy does not limit.

## Sessions

Set in `SESSION` in `backend/src/auth.ts` (#39):

| Setting | Value | What it means |
|---|---|---|
| `expiresIn` | 30 days | The session's lifetime. Apps check the session server-to-server, which moves its database expiry forward but never passes a refreshed cookie back to the browser. So opening `/account`, or `/sign-in` while signed in, sends the browser its cookie again with a lifetime that ends when the database session ends (#48). The owner signs in again only after 30 days without using any app, or after 30 days without opening an auth page |
| `updateAge` | 1 day | A session used after a day gets its database expiry moved forward |
| `cookieCache` | off | The cache cookie would save database reads only for its `maxAge` after sign-in, and a signed-out or removed session would stay usable that long. `@sirloinbh/auth-client` already caches each successful check for 30 seconds, so a sign-out or a removed email reaches every app within 30 seconds |

The API deletes expired `session` and `verification` rows, and `rateLimit` rows not used for an hour, on start and then every 24 hours (#155, `backend/src/retention.ts`), so an IP address or a user agent does not stay after the session has ended. Better Auth itself removes an expired session only when its cookie comes back. The account page, the export and the internal API read only sessions that have not expired.

## Passkeys

Built on `@better-auth/passkey` 1.7.31 (pinned to the version of `better-auth`, which `backend/test/versions.test.ts` checks, #165; it brings `@simplewebauthn/server` and `@simplewebauthn/browser`). Better Auth's migration creates the `passkey` table on start.

- Register a passkey while signed in: `/account`, "Add a passkey". Registering needs a session, so a stranger cannot add one. Add at least two (for example a phone and a laptop, or a hardware key), so losing one device is not the end.
- Sign in: `/sign-in`, "Sign in with a passkey". The session is created through the same hooks as GitHub and Google, so an email removed from `ALLOWED_EMAILS` is refused, and the sign-in line is logged with provider `passkey`.
- The relying party ID is the host of `BETTER_AUTH_URL` (`auth.daysofme.com`; `localhost` locally), so passkeys work only on these pages, which is where every sign-in happens.
- A real registration needs a browser and HTTPS (or `localhost`); the tests cover the options, the guards, the account page, and the limits, not a real authenticator.

## Provider tokens

Of a GitHub or Google account the service keeps the provider's account ID, not its access, refresh or ID token (#161): nothing calls the provider after the sign-in.

## Request limits

Better Auth's rate limit, set in `RATE_LIMIT` in `backend/src/auth.ts` (#37). It counts requests to `/api/auth/*` per client IP and path, in the database (`rateLimit` table, created by `dist/migrate.js`; a restart or deploy keeps the counts, #33). 429s are counted per IP and sent to shared-security as one `rate_limit.hit` event per IP per minute (IP, count, top paths). Over the limit, the answer is `429` with `X-Retry-After` in seconds.

Better Auth counts a request before it looks for the endpoint, so a made-up path would add a row. A path under `/api/auth` that is not one of its endpoints is therefore answered `404` before Better Auth sees it (#155, `endpointPaths` in `backend/src/auth.ts`). `/callback/*` accepts only `github` and `google`, and `/reset-password/:token` is not served because there are no passwords. A new endpoint without a path parameter works by itself; one with a parameter must be added there.

| Path under `/api/auth` | Limit |
|---|---|
| `/sign-in/*`, `/link-social`, `/callback/*`, `/passkey/*` | 10 per minute |
| `/get-session` from an app container (no `X-Real-IP`) | Not limited; `@sirloinbh/auth-client` caches each check for 30 seconds |
| Everything else, including `/get-session` from a browser | 100 per minute |

The client IP comes from `X-Real-IP`, which the server's nginx sets to the address it accepted the connection from (project-standards `scripts/lib/proxy.mjs`), replacing any value the client sent. `X-Forwarded-For` is not used, because nginx appends to what the client sent and its first entry can be forged. If the proxy config stops sending `X-Real-IP`, browser requests lose their per-IP count, so keep the two in step.

The routes outside `/api/auth` have their own limits (`backend/src/request-limits.ts`), per client IP and per minute, kept in memory. Over the limit the answer is `429` with `Retry-After`, counted in the same `rate_limit.hit` event. A request without `X-Real-IP` is not limited here either.

| Path | Limit |
|---|---|
| `/account` and everything under it | 60 per minute |
| `/avatars/*` | 120 per minute |
| `/sign-in`, `/sign-out`, `/consent`, `/about`, `/terms`, `/privacy` | 300 per minute |
| `POST /account/consent` | also 10 per user per hour |

## Request logs

Every request except `/api/health` writes one JSON line when it ends (#64, `backend/src/request-log.ts`), the same shape as the apps' managed `requestLog` (project-standards `docs/logging.md`):

```json
{"time":"2026-11-23T03:00:00.000Z","level":"info","requestId":"5f0c…","method":"GET","path":"/api/auth/get-session","status":200,"ms":4}
```

| Field | Meaning |
|---|---|
| `level` | `info` below 400, `warn` for 4xx (stdout), `error` for 5xx (stderr), so the daily report's error count lists 5xx lines with their `requestId`, `status`, and `path` |
| `requestId` | An incoming `X-Request-Id` that matches `^[\w.-]{1,128}$` is kept (apps send theirs through `@sirloinbh/auth-client`, project-standards#1082); anything else is replaced with a new UUID. It is sent back in the `X-Request-Id` response header and is also on the `sign_in` line of the same request |
| `path` | Without the query string, so the OAuth `code` and `state` and `returnTo` stay out of the log |
| `status`, `ms` | `499` with `"aborted":true` when the client went away first |

A route that fails unexpectedly answers `500` and also writes the reason as one line with the same `requestId` (#153): `"level":"error"`, `"event":"request_error"`, and the error's `name`, `code` and `message` (cut to 200 characters, no stack trace). The daily report counts both lines and lists the ID once. A 4xx writes only its request line.

The line holds no body, header, or cookie. `/api/health` is not logged, because the Compose healthcheck calls it every 60 seconds (`start_interval: 2s` while the container starts). To follow an app request: `docker logs shared-auth-api-1 2>&1 | grep '"requestId":"5f0c'`. Read the logs with `docker logs`, not `docker compose logs`: Compose needs the SSM secrets in the shell to read `compose.yaml` and stops with "required variable ... is missing a value" (only `deploy/deploy.sh` loads them).

## Database connections

The API keeps running when PostgreSQL restarts or a connection drops (#152, `backend/src/db.ts`). The lost connection writes one `"level":"error"` line (`"event":"db_connection_failed"`, the message and the error code), the requests that need the database fail until it is back, and the pool then opens a new connection by itself. A request waits at most 5 seconds for a connection, and PostgreSQL cancels a statement after 10 seconds. The migration on start (`dist/migrate.js`) has no such limit.

## Sign-in records

Every sign-in outcome writes one JSON line to the `api` logs (#33, `backend/src/signin-log.ts`), in the request log shape of project-standards `docs/logging.md`:

```json
{"time":"2026-11-23T03:00:00.000Z","level":"info","event":"sign_in","outcome":"success","provider":"github","userId":"qBcm…","ip":"203.0.113.7","userAgent":"Mozilla/5.0 …"}
{"time":"2026-11-23T03:01:00.000Z","level":"warn","event":"sign_in","outcome":"refused_not_allowed","provider":"google","email":"s***@example.com","ip":"198.51.100.4","userAgent":"Mozilla/5.0 …"}
```

| Field | Meaning |
|---|---|
| `level` | `info` for a success, `warn` for a refusal (so the daily report's error count ignores refusals) |
| `outcome` | `success`; `refused_unverified_email` (a new user whose provider did not verify the email); `refused_not_allowed` (the email is not in `ALLOWED_EMAILS`, at first sign-in or after it was removed); `refused_second_user` (an allowed email that is not the owner; link it on `/account` instead); `refused_suspended` (the account is suspended); `refused_signup_limited` (open mode: a sign-up limit was reached) |
| `provider` | `github` or `google` (`unknown` outside an OAuth callback) |
| `userId` | The owner's user id, when the user exists |
| `email` | Only for an account refused before a user existed, masked to the first letter and the domain (`s***@example.com`) |
| `requestId` | The ID of the request that signed in, the same as on its request line (#64) |
| `ip`, `userAgent` | The client address as Better Auth reads it for the session row, and the user agent (cut to 300 characters) |

No token, cookie, or full email is logged. To list them on the server: `docker logs shared-auth-api-1 2>&1 | grep '"event":"sign_in"'`.

## New sign-in alert

A successful sign-in by an owner from an IP or a device that owner has not signed in from before publishes one message to the shared SNS topic of the server signals (#36, #61, `backend/src/new-device.ts`, `backend/src/sns.ts`; topic and IAM user from project-standards#1091 and shared-aws-infrastructure#105), which sends it on to the owner's subscription. The device is the user agent without its version numbers, so a browser update is not a new device. The message names what is new, the provider, the IP, the user agent, and the time; no email address, token, or cookie.

- With `AUTH_MODE=open` only sign-ins of users with the `owner` role raise the alert; other users' new IPs and devices are remembered but not sent (they are covered by the `sign_in.new_device` security event). Without this, every sign-up would publish one message.
- Every successful sign-in is remembered in the `sign_in_seen` table (user id, `ip` or `device`, a SHA-256 hash of the value, first seen, last seen), also while the alert is off. Every sign-in refreshes `last_seen`, and a row not used for 12 months is deleted (#157), so a device in regular use stays known. Turning the alert on later therefore reports only places not seen since the first deploy with #36.
- The alert is off unless all four keys are set: `AWS_ALERT_REGION`, `AWS_ALERT_ACCESS_KEY_ID`, `AWS_ALERT_SECRET_ACCESS_KEY`, `AWS_ALERT_TOPIC_ARN` (`.env.example`; all four come from SSM under `/sirloinbh/shared-auth/alert-*`). The IAM user is the alert user of #105, which may only `sns:Publish` on that topic (and send the server metrics). The start log says `new sign-in alert: sns on` or `off` (check with `docker logs shared-auth-api-1 2>&1 | grep "new sign-in alert"`).
- The request is signed with AWS Signature Version 4 from `node:crypto` and sent with `fetch`; there is no AWS SDK package.
- A failed send never blocks the sign-in. It writes one `"level":"error"` line (`"event":"sign_in_alert_failed"`, the HTTP status only), which the daily report counts.

## Sign-up modes and roles

Set by `AUTH_MODE` (SSM `/sirloinbh/shared-auth/auth-mode`; empty means `owner-only`; any other value than `owner-only` or `open` stops the start, so a typo cannot open sign-up). It is one setting for the whole service; the per-app mode (#1592) will refuse a user inside an owner-only app.

| | `owner-only` | `open` |
|---|---|---|
| New user | Only an email in `ALLOWED_EMAILS`, and only the first one | Any GitHub or Google account |
| Session | Created only while the email is still in `ALLOWED_EMAILS` | Created for any user |
| On start | Sessions of users no longer in `ALLOWED_EMAILS` are deleted | Not done |

- **Role**: every user has `role`: `owner` for an email in `ALLOWED_EMAILS` (in both modes), otherwise `user`. It is set only by the server (never by a request), returned in the session (`/api/auth/get-session` → `user.role`), and re-synced from `ALLOWED_EMAILS` on every start, so a user created before roles existed gets one.
- **Per-app mode** (#101, project-standards#1592): `backend/src/apps.generated.ts` holds each app's `mode` (`auth.mode` in the registry, synced from project-standards; absent means `open`; workout-memo and health-log are `owner-only`). An app's session check sends its name in `X-Sirloinbh-App` (`@sirloinbh/auth-client` 1.2.0, `app` option). For an owner-only app, a signed-in user who is not the owner gets `403 {"error":"owner_only"}`; `/sign-in?returnTo=<owner-only app>` shows "This app is private" (403) instead of redirecting a non-owner. A check without the header is not limited by mode, so an owner-only app is protected only once it sends its name; keep `AUTH_MODE=owner-only` until every app does. To change the list, change the registry.
- **Consent gate** (#103, project-standards#1593): `backend/src/consent.ts` holds `CONSENT_VERSION` (raise it when the terms or the privacy policy change). A user without a consent record for that version gets `403 {"error":"consent_required"}` from a session check over the private network (one without `X-Real-IP`, with or without an app name; one without a name also writes a `session_check_without_app` log line), and `/sign-in` sends them to `/consent?returnTo=<url>` first. Every provider and passkey sign-in comes back through `/sign-in`, so this and the owner-only check run before the app opens. A request through the public proxy is not gated: it goes to Better Auth and its rate limit. The page offers "Agree and continue" and, separately, "Agree, and allow sensitive data"; `POST /account/consent` (`{ "version": "<the version shown>", "sensitive": boolean }`, JSON, this origin only) writes one `consent` row per document (`terms`, `privacy`, `sensitive`) with the version, time and IP, and sets `user.consentVersion` and `user.sensitiveConsent`, in one transaction. A version other than the current one gets `409` and writes nothing, so nobody accepts a text they have not seen (#154). `{ "withdraw": true }` withdraws the sensitive consent (`withdrawnAt`) from a page of any version and never accepts the terms. `/account` says when a new version needs consent. After a withdrawal, apps marked `sensitive` in that list (workout-memo, health-log) answer `403 sensitive_consent_required` until it is given again. The owner is exempt.
- **Plan in the session** (#1625, project-standards#1585): with `BILLING_API_TOKEN` set, the session's `plan` comes from shared-billing (`GET http://shared-billing-api:3118/internal/plans/:userId`, address overridable with `BILLING_PLANS_URL`; SSM `/sirloinbh/shared-billing/internal-api-token`), cached 15 seconds per user, so with auth-client's 30-second check cache a plan change shows in an app within a minute. When billing is off, down or answers something unexpected the plan is `free` for 10 seconds at a time; sign-in never waits on billing for more than 1.5 seconds. Without the token every user stays on `free`.
- **Payments in the account center** (#1628, project-standards#1585): with `BILLING_API_TOKEN` set, the Plan section lists the signed-in user's paid donations (amount, date, refunded amount, PortOne receipt link) from shared-billing (`GET http://shared-billing-api:3118/internal/payments?user=<id>`, address overridable with `BILLING_PAYMENTS_URL`) and links to `BILLING_DONATE_URL` (default `https://billing.daysofme.com/donate`). Below the list it names `PRIVACY_CONTACT_EMAIL` for refund requests, or nothing while that is not set, because the terms have no refund rules yet (#167). The user id comes from the session only; rows of another user and non-https receipt links are dropped. When billing does not answer the section says so. `/account/export` includes the same payments without receipt links. Plan change and cancellation links arrive with paid plans (ADR-0034).
- **Suspend and restore** (#106, project-standards#1595): `POST /internal/users/:id/suspend` (`{ "reason": "..." }`) and `POST /internal/users/:id/restore`, called by shared-security over the Docker network with `Authorization: Bearer <INTERNAL_API_TOKEN>` (SSM `/sirloinbh/shared-auth/internal-api-token`). Without the token the API answers 404, and so does any request that came through the public proxy (it carries `X-Real-IP`). A suspension sets `user.suspendedAt` and `suspendedReason`, deletes every session of the user (apps see 401 within the 30-second cache) and makes every new sign-in end at `/sign-in?error=suspended`; a restore clears both. The owner cannot be suspended. Each call writes a `account_suspended` or `account_restored` log line (forwarded to shared-security by project-standards#1605).
- **Internal users API** (project-standards#1661): with the same token and the same rules, shared-security reads `GET /internal/users?q=&limit=` and `GET /internal/users/:id` and ends sessions with `POST /internal/users/:id/sessions/revoke`. The answers hold account data only, never app content, an IP address or a token:
  - `GET /internal/users` searches by email (contains) or exact id; an empty `q` lists the newest users, `limit` is 1 to 50 (default 20). Answer: `{ "users": [{ id, email, name, role, plan, suspended, createdAt }] }`.
  - `GET /internal/users/:id`: `{ id, email, name, image, role, plan, timeZone, locale, createdAt, suspended: { at, reason } | null, signInMethods: [{ provider, linkedAt }], passkeys: <count>, consents: [{ document, version, acceptedAt, withdrawnAt }], sessions: { active, lastUsedAt } }`, or 404.
  - `POST /internal/users/:id/sessions/revoke` ends every session of the user: `{ "status": true, "revoked": <count> }`, or 404.
  - `plan` is the plan the session shows, from shared-billing, and is left out while `BILLING_API_TOKEN` is not set (#156).
- **Profile** (#110, project-standards#1599): in the Profile section a user edits the display name (1 to 60 characters), time zone (any IANA name the runtime knows, also `UTC`, but no offset such as `+09:00`; `Asia/Seoul` by default, #160) and language tag (`ko` by default) through `POST /account/profile` (JSON, this origin only, validated in `backend/src/profile.ts`; `role`, `plan` and the like cannot be sent there). A change shows in the next session check, so apps see it within their 30-second cache. The image comes from GitHub or Google, or is uploaded through `POST /account/avatar`; it can be removed with `removeImage`. The form is saved by `/assets/forms.js`.
- **Sign-up limits** (#114, project-standards#1326): in open mode a new sign-up is refused (`/sign-in?error=signup_limited`) after `SIGNUP_LIMIT_PER_IP_HOUR` sign-ups from one IP in an hour (default 5) or `SIGNUP_LIMIT_PER_DAY` in total in 24 hours (default 200); `0` turns a limit off. The owner is never refused. Counts are in memory (a restart clears them), a refusal logs `refused_signup_limited` and sends `sign_up.refused`. A new user is created only when the provider says the email is verified (`email_unverified` otherwise), and a sign-in is never attached to an existing user by matching address: a second provider is added only from `/account`, and it too needs a verified email. Sign-in requests keep Better Auth's limit (10 per minute per IP, "Request limits" below).
- **Plan and consent version**: the session also carries `user.plan` (`free` until shared-billing sets it) and `user.consentVersion` (empty until the consent gate records one). Like `role`, they are set only by the server; Better Auth's own `POST /api/auth/update-user` is disabled (`disabledPaths`, 404), so the name, image and these fields change only through `/account/profile` and `/account/avatar`, which validate them (#139).
- **Delete my account**: a signed-in user with the `user` role can delete their account (`POST /api/auth/delete-user`, from a session younger than a day). The owner role is refused. After the deletion shared-auth posts `{"event":"user.deleted","userId","at"}` to each address in `APP_EVENT_URLS` (private Docker addresses, comma-separated) with `Authorization: Bearer <APP_EVENT_SECRET>`, and writes one `user_deleted` log line (a failing app is listed by host and status, never blocks the deletion). Each app must delete that user's data when it receives the event. No app has a receiver yet (project-standards#1323). While `APP_EVENT_URLS` is empty, `/account`, `/terms` and `/privacy` say that only the sign-in account is deleted and how to ask for the app data to be deleted (`DELETION` in `backend/src/pages.ts`, #151), a deletion logs `user_deleted` as a warning, and the start log warns when `AUTH_MODE` is `open`. Setting `APP_EVENT_URLS` brings back the text that every app deletes the data, so set it only once every app that keeps user data has a receiver, and raise `CONSENT_VERSION` with it, because the policy text changes.

## Security events

shared-auth sends security events to shared-security (#112, ADR-0033 section 3, `backend/src/security-events.ts`): `POST http://shared-security-api:3118/events` with the `shared-auth` token (sirloinbh/shared-security `docs/sending-events.md`). Facts only: no token, cookie, query string or full email. An event carries the user id, IP address and user agent where they are known, and a sign-in refused before a user existed carries the masked email (`s***@example.com`), as its log line does.

| Type | When |
|---|---|
| `sign_in.success`, `sign_in.failed` (`reason`: `not_allowed`, `second_user`, `suspended`, `signup_limited`, `unverified_email`) | Every sign-in outcome (the same one as the `sign_in` log line) |
| `sign_in.new_device` | A success from an IP or device not seen before |
| `sign_up` | A new user (`provider`, `role`) |
| `sign_up.refused` | Open mode: a new sign-up over a limit (`limit`, `provider`, #114) |
| `rate_limit.hit` | 429 answers, one per IP per minute (`count`, `window`, `topPaths`) |
| `provider.linked`, `provider.unlinked` | An account row is created or deleted (a sign-up also links its first provider) |
| `passkey.added`, `passkey.removed` | The passkey endpoints succeed |
| `session.revoked`, `session.revoked_all`, `session.revoked_others`, `session.signed_out` | The matching endpoints succeed |
| `account.suspended`, `account.restored`, `account.sessions_revoked` | The internal API (#106, project-standards#1661); the last one with the number of sessions (`revoked`) |
| `consent.accepted`, `consent.withdrawn` | `POST /account/consent` (#103) |
| `account.deleted` | A user deleted their account |

- Off until `SECURITY_EVENTS_TOKEN` is set (SSM `/sirloinbh/shared-auth/security-events-token`, the same value as the `shared-auth` entry of shared-security's `INTAKE_TOKENS`). `SECURITY_EVENTS_URL` defaults to `http://shared-security-api:3118/events`. The start log says `security events: on` or `off`.
- Sending never delays or fails a request: events wait in a queue of 100, go out one at a time with a 2 second timeout, a failure writes one `security_event_failed` line, and in a full queue `rate_limit.hit` events are dropped before other types (`security_event_dropping` when it starts, `security_event_dropped` with the count after). Client text is cut to the intake's limits, and each event carries the time it happened. On shutdown the service waits up to 3 seconds for running new-device checks and the queue, and logs `shutdown_events_left` with what did not go out.
- **To switch on**, once shared-security is deployed: add the token to SSM and put this container on its Docker network (`shared-security: { name: shared-security, external: true }` under `networks`, and the service joins it, as with `shared-auth` for the apps). `compose.yaml` does not do this yet, because an external network that does not exist stops `docker compose up`.

## Registry values

Slot 10 in `sirloinbh/project-standards` `registry/projects.json` (`sharedServices`): web `8110` (published on `127.0.0.1`, forwarded by the server proxy), API `3110` inside the container, DB `15410` (local only).

## Configuration

Every key is in [.env.example](.env.example). On the server the secret values come from AWS SSM under `/sirloinbh/shared-auth/` (ADR-0014); never write them into the repository, logs, or chat.

## Local run and tests

```bash
cd backend
npm ci
npm test            # tsx --test; Better Auth's in-memory adapter, no database needed
npm run typecheck
```

`backend/test/postgres.test.ts` runs the migration, a sign-in and sign-out, the consent and the known devices on a real PostgreSQL (#199). It is skipped unless `TEST_DATABASE_URL` names a server where it may create a database, for example `postgres://postgres@127.0.0.1:5432/postgres`; it drops that database at the end. `npm run migrate:ci` runs the built migration (`npm run build` first) on `DATABASE_URL` with test settings, for the central CI.

A full local run needs Docker and a filled `.env`: `docker compose up --build`, then `http://localhost:8110/sign-in`. On SIGTERM (`docker compose stop`, or a deploy replacing the container) the API stops taking requests, lets open ones finish for up to 5 seconds, closes the database pool, and exits; `init: true` in `compose.yaml` forwards the signal to node. GitHub and Google send the browser back only to the registered `https://auth.daysofme.com` callbacks, so a real sign-in works only on the server.

## Server deploy [User]

Before the first deploy, the server must be 2 GB (project-standards #550, `docs/costs.md`), the `auth` DNS record and SSM read access must be applied (shared-aws-infrastructure #40), and the proxy must forward `auth.daysofme.com` (project-standards `docs/server-proxy.md`, "Changes later").

First time, in an `ssh` session on the server:

```bash
sudo install -d -o ubuntu -g ubuntu /opt/shared-auth
git clone https://github.com/sirloinbh/shared-auth.git /opt/shared-auth
cd /opt/shared-auth && bash deploy/deploy.sh
```

`deploy/deploy.sh` creates `.env` with a new DB password on the first run, reads the keys marked `@ssm=` in `.env.example` with the server's reader key, builds and starts the containers under the shared deploy lock, and waits for `/api/health`. Later updates: `cd /opt/shared-auth && bash deploy/deploy.sh`.

Then open `https://auth.daysofme.com/sign-in`, sign in with one provider, and link the other on `/account`.

### Automatic deploys and backups

The same timers as the apps except the 5-minute health check, installed once as root (shared-auth#7). The daily report timer came later (#11, project-standards#967): on a server that already has the other timers, run `install-backup.sh` once more to add it (user step; it reinstalls the backup and restore-check units unchanged):

```bash
sudo bash /opt/shared-auth/deploy/install-autodeploy.sh
sudo bash /opt/shared-auth/deploy/install-backup.sh
```

| Timer | What it does |
|---|---|
| `shared-auth-autodeploy` | Every 2 minutes: when `origin/main` moved and every workflow run for that commit passed, moves the checkout to it and runs `deploy/deploy.sh --no-pull`. A failed commit is skipped until the next one (`.autodeploy-failed`). Until CI arrives with the central sync, no commit has a passing run, so it waits |
| `shared-auth-backup` | 03:30 Seoul: `pg_dump` to `/var/backups/auth` (14 days) with row counts, copied to `s3://<backup bucket>/shared-auth/` when `/opt/project-standards/.env` names the bucket |
| `shared-auth-restore-check` | Sunday 04:30 Seoul: restores the newest dump into a throwaway container and compares the row counts |
| `shared-auth-report` | 04:00 Seoul: `deploy/report.sh` sends one line to the healthchecks.io `report` check: memory, disk, the deployed commit, container memory, and the API error count with up to 5 `<requestId> <status> <path>` entries (lines with `"level":"error"` since the last report, plus the lines `deploy/remote-deploy.sh` saved from a replaced container). The signal fails over `REPORT_MEMORY_PERCENT` (85), `REPORT_DISK_PERCENT` (90), or `REPORT_ERROR_LIMIT` (0) in this repo's `.env`. To see the line only: `bash /opt/shared-auth/deploy/report.sh line` |

`deploy/deploy.sh` also dumps the database before each deploy (label `predeploy`). It takes the server's deploy lock (`/run/lock/apps-deploy.lock`) and the dumps take the backup lock (`/run/lock/apps-backup.lock`), shared with the apps. Optional healthchecks.io signals: `HEALTHCHECK_URL_DEPLOY`, `HEALTHCHECK_URL_BACKUP`, `HEALTHCHECK_URL_RESTORE`, and `HEALTHCHECK_URL_REPORT` in this repo's `.env`. Logs: `journalctl -u shared-auth-autodeploy` (and `-backup`, `-restore-check`, `-report`).

The database holds the users (the owner and, in open mode, everyone who signed up), linked accounts, sessions, passkeys, consent records (kept as the record the law asks for), suspensions, uploaded profile images, and `sign_in_seen`. Signing in again recreates only the users, accounts and sessions; passkeys, consent records, suspensions, uploaded images and the seen-devices list are lost with the database, so the nightly dump matters. To restore a dump: `gunzip -c /var/backups/auth/<dump>.sql.gz | docker exec -i shared-auth-db-1 psql -U auth -d auth` into an empty database.
