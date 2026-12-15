# "My apps" in the account center (project-standards#1601)

The account page lists the apps that answered the standard summary call (`GET /internal/users/:userId/summary`, project-standards `docs/me-summary.md`): the app name, how many records it keeps for the user, the last change, and a link to open it. Numbers and dates only, never content. Apps are asked at once with a 2 s timeout each, and an app that is off, slow or answers something unexpected is left out, so the page never waits on one app.

- `backend/src/app-summaries.ts`: `parseSummaryApps`, `createSummaryReader`.
- Config: `ME_SUMMARY_APPS`, JSON `{ "<app>": { "url": "http://<app>-api:<api port>", "token": "<that app's ME_SUMMARY_TOKEN>" } }` (secret, SSM `/sirloinbh/shared-auth/me-summary-apps`). Empty keeps the section as before. Setting it and the per-app tokens is a user step, done as each app adopts the route (lane-2, #1600).
- `compose.yaml`: the api also joins the external `shared-ai` network, where the app APIs have the alias `<app>-api`.
- Per-app export and delete links wait for #1323's per-app data rights.
- Tests: `backend/test/app-summaries.test.ts`.
