# 108 Account center layout

Project-standards#1598. `/account` is split into sections with an anchor navigation (`ACCOUNT_SECTIONS` in `pages.ts`), nothing inline (CSP kept: the delete confirm is `data-confirm` read by `/assets/pages.js`). New blocks: Profile (read-only until #1599), Consents, My apps and AI usage (empty states), Plan, Delete my account. Tests: `backend/test/pages.test.ts`. The existing account tests pass unchanged.
