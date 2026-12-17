# 1628: plan, payments and receipts in the account center

- `billing-payments.ts`: reads one user's payments from shared-billing with the read token (`BILLING_API_TOKEN`), validates each row, keeps only https receipt links and sums succeeded refunds.
- `pages.ts`: the Plan section shows the plan, paid donations with date, refunded amount and receipt link, a donation link, and a fixed message when billing does not answer. Unfinished payments are not listed.
- `/account/export` includes the payments (no receipt links).
- New optional keys `BILLING_PAYMENTS_URL` and `BILLING_DONATE_URL`. Nothing changes until `BILLING_API_TOKEN` is set.
- Not built (ADR-0034): plan change and cancellation links, which arrive with paid plans.
- Tests: `test/billing-payments.test.ts` (reader, section, page and export for the signed-in user only). Full suite: 128 pass.
