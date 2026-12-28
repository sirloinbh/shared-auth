import type { Server } from 'node:http';

// On SIGTERM (docker compose stop or a deploy) stop taking requests, let open ones finish, close the
// database pool, and exit. Keep-alive sockets are closed as soon as they go idle, and a request that
// hangs longer than `graceMs` is cut off, so neither holds the container up.
export function closeGracefully(server: Server, closePool: () => Promise<void>, graceMs = 5000): Promise<void> {
  const sweep = setInterval(() => server.closeIdleConnections(), 50);
  const timer = setTimeout(() => server.closeAllConnections(), graceMs);
  return new Promise<void>((resolve) => server.close(() => resolve()))
    .finally(() => {
      clearInterval(sweep);
      clearTimeout(timer);
    })
    .then(closePool);
}

/**
 * Sends what is still waiting before the process exits: the running new-device alerts first (they raise events), then the
 * event queue. It waits at most `timeoutMs`, so a receiver that does not answer cannot hold up a deploy, and logs what was left.
 */
export async function drainEvents({ alerts, sender, timeoutMs = 3000, log = console.error }: { alerts: Set<Promise<unknown>>; sender: { idle: () => Promise<void>; pending: () => number }; timeoutMs?: number; log?: (line: string) => void }): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const done = Promise.allSettled([...alerts]).then(() => sender.idle());
  await Promise.race([done, new Promise<void>((resolve) => (timer = setTimeout(resolve, timeoutMs)))]);
  clearTimeout(timer);
  if (alerts.size || sender.pending()) log(JSON.stringify({ time: new Date().toISOString(), level: 'warn', event: 'shutdown_events_left', events: sender.pending(), alerts: alerts.size }));
}
