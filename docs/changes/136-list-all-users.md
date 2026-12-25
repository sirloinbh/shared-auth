# Read every user in syncRoles and revokeRemovedUsers (#136)

Both start-up jobs called `internalAdapter.listUsers()` with no limit, and Better Auth then applies its default of 100 rows. In open mode (200 sign-ups a day) the table passes 100 users quickly, so users past the first 100 kept their sessions after a switch back to owner-only, and kept `role: 'owner'` after their email left `ALLOWED_EMAILS`.

| File | Change |
|---|---|
| `backend/src/auth.ts` | New `listAllUsers` reads pages of 100 sorted by `createdAt` until a short page; `syncRoles` and `revokeRemovedUsers` use it. All pages are read before any row is changed |
| `backend/test/open-signup.test.ts` | A test with 130 users for both functions |
