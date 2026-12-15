# 103 Consent gate

Project-standards#1593. New `consent` table (plugin schema; created on start), `/consent` page, `POST /account/consent`, the gate in the `get-session` guard (`consent_required`, `sensitive_consent_required`), and a placeholder `/terms`. The owner is exempt, so nothing changes for the owner. Tests: `backend/test/consent.test.ts`.
