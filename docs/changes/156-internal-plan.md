# Report the real plan to the admin console, and log why a request failed (#156, #153)

Issues: https://github.com/sirloinbh/shared-auth/issues/156, https://github.com/sirloinbh/shared-auth/issues/153

The internal users API read `plan` from the user row, which nothing writes since #1625, so a donor showed as `free` in the admin console. A route that threw answered 500 and dropped the error, so nothing was left to diagnose.

| File | Change |
|---|---|
| `backend/src/suspension.ts` | `plan` comes from the plan reader for the detail and for the users of the returned page, and is left out without a reader |
| `backend/src/app.ts`, `backend/src/server.ts` | Pass the plan reader on; the error handler logs a 500 |
| `backend/src/request-log.ts` | `requestErrorLine`: one JSON line with the request ID, error name, code and message |
| `backend/test/internal-users.test.ts`, `backend/test/request-log.test.ts` | Session and internal API agree on a non-free plan; a throwing route writes one line, a 4xx none |
| `README.md` | "Request logs", "Internal users API" |

Choices:

- The event is `request_error`, the name the apps' managed error handler uses. The message is cut to 200 characters, as in `db_connection_failed`.
- When billing does not answer, the plan is `free`, as in the session.
- Each 500 now adds two lines to the error count of the daily report. `deploy/report.sh` is written for that and lists the request ID once.
