# 99 Plan and consent version in the session

Project-standards#1594. `user.plan` (default `free`) and `user.consentVersion` (default empty) are server-set fields returned by `get-session`, next to `role`. Test: `backend/test/open-signup.test.ts`. No behaviour change for the owner; the migration adds two columns on start.
