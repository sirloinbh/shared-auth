# 114 Sign-up limits

Project-standards#1326 (the shared-auth part). `backend/src/signup-limit.ts`, the check in the user create hook, `SIGNUP_LIMIT_PER_IP_HOUR` and `SIGNUP_LIMIT_PER_DAY`. Tests: `backend/test/signup-limit.test.ts`. Applies only in open mode, so nothing changes while `AUTH_MODE` is `owner-only`.
