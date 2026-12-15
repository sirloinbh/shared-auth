# AI usage section in the account center (project-standards#1602)

The account page shows this month's AI tokens against the user's limit (a meter, or "no monthly limit" for the owner). shared-auth asks shared-ai's existing `GET /api/chat/usage` over the private network and forwards only the user's own shared session cookies, so a user sees their own usage only and no new secret is needed. If shared-ai is off or does not answer, the section says so and the page still loads (2 s timeout).

- `backend/src/ai-usage.ts`, wired through `createApp({ aiUsage })` and `AI_USAGE_URL` (default `http://shared-ai-api:3111/api/chat/usage`).
- shared-ai needs the alias `shared-ai-api` on the `shared-auth` network (shared-ai PR).
- Tests: `backend/test/ai-usage.test.ts`.
