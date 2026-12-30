# Bring the README and the refund sentence in step with the service (#166, #167)

Issues: https://github.com/sirloinbh/shared-auth/issues/166, https://github.com/sirloinbh/shared-auth/issues/167

The README said events carry no email, called the terms a placeholder, counted six SSM keys, and left out two event types. The payments section said "Refunds follow the terms", but the terms have no refund rules yet.

| File | Change |
|---|---|
| `README.md` | Internal API answers, all event types, the masked email, SSM keys without a count, no placeholder sentence |
| `AGENTS.project.md` | The sign-in rule covers owner-only and open mode |
| `backend/src/pages.ts`, `backend/src/app.ts` | The payments section names the contact address for refund requests |
| `backend/test/billing-payments.test.ts` | With and without a contact address |

The terms and the privacy policy did not change, so `CONSENT_VERSION` stays. Refund terms and a new version belong to the billing launch (project-standards#1585).
