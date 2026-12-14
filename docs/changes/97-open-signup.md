# 97 Open sign-up mode with owner and user roles

Project-standards#1320, ADR-0033.

- `AUTH_MODE` (`owner-only` default, `open`): in open mode any GitHub or Google account can sign up; sessions are no longer checked against `ALLOWED_EMAILS` and the start-up sign-out of removed emails is skipped.
- `role` on the user (`owner` for `ALLOWED_EMAILS`, otherwise `user`), server-set only, in the session, synced on start.
- Account deletion (`/api/auth/delete-user`) for `user` accounts; the owner is refused. `user.deleted` is posted to `APP_EVENT_URLS`.
- Tests: `backend/test/open-signup.test.ts`.
- Default stays `owner-only`, so merging changes nothing until the user sets `AUTH_MODE=open`. Do not set it before the per-app mode (#1592) is deployed: an open service would admit any account to workout-memo and health-log too.
- Not here: `@sirloinbh/auth-client` exposing `role` (project-standards#1594).
