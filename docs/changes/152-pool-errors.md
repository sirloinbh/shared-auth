# Keep the API alive when a database connection drops (#152)

Issue: https://github.com/sirloinbh/shared-auth/issues/152

The pool had no `error` listener. pg reports an idle client that lost its connection as an `error` event, and Node ends the process for one nobody listens to, so a database restart stopped the sign-in of every app until Docker restarted the container.

| File | Change |
|---|---|
| `backend/src/db.ts` | `createPool`: listeners on the pool and on each connected client that write one JSON error line, a 5 second connection timeout, a 10 second statement timeout |
| `backend/src/server.ts` | Uses `createPool` |
| `backend/test/db.test.ts` | Emits `error` on the pool and on a client, checks the options, and queries a closed port |
| `README.md` | "Database connections" |

Choices:

- The migration (`dist/migrate.js`) keeps its own pool without the limits: a schema change may take longer than 10 seconds, and a failed migration should end the process.
- The recipe is the apps' `createPool`, except that an error on the pool itself is logged too. An idle client reports the same error twice, so it is logged once per error object.

Not checked: a real database restart. The tests use no database.
