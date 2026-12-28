# Aggregate rate-limit events and keep queued security events (#175)

Cards: sirloinbh/shared-security#77 and #78. One change, because both rewrite how an event is queued.

| File | Change |
|---|---|
| `backend/src/rate-limit-events.ts`, `backend/src/app.ts` | 429s are counted per IP and sent as one `rate_limit.hit` event per IP per minute, instead of a `rate_limited` event each |
| `backend/src/security-events.ts` | Text is cut to the intake's limits, `occurredAt` is set when the event is queued, and a full queue drops rate-limit events first |
| `backend/src/shutdown.ts`, `backend/src/server.ts` | A shutdown sends the counted and queued events and waits for running new-device checks, for at most 3 seconds |
