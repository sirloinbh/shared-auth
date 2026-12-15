# 106 Suspend and restore users

Project-standards#1595. `suspendedAt` and `suspendedReason` user fields, the internal API in `backend/src/suspension.ts`, the `suspended` refusal, and `INTERNAL_API_TOKEN`. Tests: `backend/test/suspension.test.ts`. Without the token nothing is reachable, so deploying changes nothing until the user adds the SSM parameter.
