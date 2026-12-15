# Profile image upload (project-standards#1649)

A user can upload a profile image on the account page. Decision (user, 2026-12-16): PNG or JPEG up to 1 MB, checked by its first bytes and size (at most 4096 by 4096 pixels), not re-encoded, stored in shared-auth's Postgres.

- `backend/src/avatar.ts`: the check, the `user_avatar` table (`bytea`, removed with the user, created by `migrate.ts`), memory and Postgres stores.
- `POST /account/avatar` (raw body, same Origin rule as the other account routes) stores the file and sets the user's `image` to `<auth origin>/avatars/<user id>?v=<time>`; apps get it as `image` within the session cache time.
- `GET /avatars/:id` serves the file with a content type taken from the bytes, `nosniff`, the strict CSP, `Content-Disposition: inline` and a year of caching (the URL changes with each upload).
- Removing the image (`removeImage`) deletes the stored file. Errors now answer JSON with the normal headers (a body over the limit is 413).
- The apps' managed CSP already allows `img-src https:`, so no template change was needed.
- Tests: `backend/test/avatar.test.ts`.
