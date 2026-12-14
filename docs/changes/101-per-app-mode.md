# 101 Per-app mode

Project-standards#1592. `apps.ts` carries each app's mode; `get-session` with `X-Sirloinbh-App` answers 403 `owner_only` for a non-owner of an owner-only app; `/sign-in` shows a private-app page. Tests: `backend/test/app-mode.test.ts`. No effect while `AUTH_MODE` is `owner-only` (every user is the owner).
