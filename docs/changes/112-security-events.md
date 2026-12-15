# 112 Send security events to shared-security

Project-standards#1605. `backend/src/security-events.ts` (bounded queue sender, no-op without a token), hooks in `auth.ts`, `app.ts` and `suspension.ts`, `SECURITY_EVENTS_URL` and `SECURITY_EVENTS_TOKEN`. Tests: `backend/test/security-events.test.ts` (queue, drop, no-op, and each event from a fake intake). Joining the `shared-security` Docker network is not in `compose.yaml` yet (see the README).
