# 1625: the plan in the session comes from shared-billing

- `plan-reader.ts`: asks shared-billing for a user's plan with a service token, caches 15 s (10 s for a failure), shares concurrent requests, validates the plan name, and answers `free` when billing is off, down or odd.
- `auth.ts`: a Better Auth `customSession` plugin replaces `user.plan` in every session response (apps, the account page) when a reader is configured.
- New keys `BILLING_API_TOKEN` (SSM `/sirloinbh/shared-billing/internal-api-token`, a user step) and `BILLING_PLANS_URL`. Until the token is set nothing changes: every user stays on `free`.
- shared-billing joins the `shared-auth` network (alias `shared-billing-api`), so this repo's compose network list is unchanged.
- Tests: `test/plan-reader.test.ts` (token header, cache, concurrency, failures, config switch, session shows `donor` then `free` when billing goes down).
