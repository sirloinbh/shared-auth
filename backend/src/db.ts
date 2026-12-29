// The PostgreSQL pool of the API (#152). pg reports a lost connection as an `error` event, and an event nobody listens
// to ends the process, so a database restart would take the sign-in of every app down. The recipe follows createPool in
// project-standards templates/app/backend/src/standard/db.ts (sirloinbh/project-standards#1003).
import pg from 'pg';

/** How long a request waits for a connection, new or from the pool, before it fails. */
export const CONNECTION_TIMEOUT_MS = 5_000;
/** How long one statement may run before PostgreSQL cancels it. Every query here is a small lookup or write. */
export const STATEMENT_TIMEOUT_MS = 10_000;

type ErrorSource = { on: (event: 'error', listener: (err: Error) => void) => unknown };
type PoolEvents = {
  on(event: 'error', listener: (err: Error) => void): unknown;
  on(event: 'connect', listener: (client: ErrorSource) => void): unknown;
};

/** The error line, in the shape the daily report counts ("level":"error"). No connection string and no stack trace. */
export function poolErrorLine(err: Error, now = new Date()): string {
  const code = (err as { code?: unknown }).code;
  return JSON.stringify({ time: now.toISOString(), level: 'error', event: 'db_connection_failed', message: 'Database connection failed', error: err.message.slice(0, 200), ...(code === undefined ? {} : { code }) });
}

/**
 * Logs connection errors instead of letting them end the process. The pool reports only idle clients: pg stops
 * listening on a client while it is checked out, so each client gets its own listener too. An idle client's error
 * reaches both with the same error object, and is logged once.
 */
export function logPoolErrors<P extends PoolEvents>(pool: P, log: (line: string) => void = console.error): P {
  const logged = new WeakSet<Error>();
  const onError = (err: Error) => {
    if (logged.has(err)) return;
    logged.add(err);
    log(poolErrorLine(err));
  };
  pool.on('error', onError);
  pool.on('connect', (client) => client.on('error', onError));
  return pool;
}

export function createPool(connectionString: string, log?: (line: string) => void): pg.Pool {
  return logPoolErrors(new pg.Pool({ connectionString, max: 5, connectionTimeoutMillis: CONNECTION_TIMEOUT_MS, statement_timeout: STATEMENT_TIMEOUT_MS }), log);
}
