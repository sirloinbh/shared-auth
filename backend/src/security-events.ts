// Sends security events to shared-security (#112, ADR-0033 section 3): POST http://shared-security-api:3118/events with
// the service token (sirloinbh/shared-security docs/sending-events.md). Events are facts, never content: no token,
// cookie, password, query string or full email. Sending never delays or fails the request that caused the event.

export type SecurityEvent = { type: string; userId?: string | undefined; ip?: string | null | undefined; userAgent?: string | null | undefined; details?: Record<string, unknown> };
export type EmitSecurityEvent = ((event: SecurityEvent) => void) & {
  /** Resolves when the queue is empty (tests and shutdown). */
  idle: () => Promise<void>;
  /** Events not yet sent, the one being sent included. */
  pending: () => number;
};

// The intake refuses a longer field (shared-security backend/src/events.ts), and some are text the client chose.
const MAX_USER_AGENT = 512;
const MAX_IP = 64;
const MAX_USER_ID = 128;
const MAX_DETAIL_TEXT = 256;

const capped = (event: SecurityEvent): SecurityEvent => ({
  ...event,
  userId: event.userId?.slice(0, MAX_USER_ID),
  ip: event.ip?.slice(0, MAX_IP),
  userAgent: event.userAgent?.slice(0, MAX_USER_AGENT),
  ...(event.details ? { details: Object.fromEntries(Object.entries(event.details).map(([key, value]) => [key, typeof value === 'string' ? value.slice(0, MAX_DETAIL_TEXT) : value])) } : {}),
});

/** Dropped first when the queue is full: a flood must not push out sign-in events. */
const EXPENDABLE = 'rate_limit.hit';

import type { SignInEvent } from './signin-log.js';

/** The security event for a sign-in outcome (#112): `sign_in.success`, or `sign_in.failed` with the refusal reason. */
export function signInSecurityEvent(event: SignInEvent): SecurityEvent {
  const base = { userId: event.userId, ip: event.ip, userAgent: event.userAgent };
  return event.outcome === 'success'
    ? { type: 'sign_in.success', ...base, details: { provider: event.provider } }
    : { type: 'sign_in.failed', ...base, details: { provider: event.provider, reason: event.outcome.replace(/^refused_/, ''), ...(event.email ? { email: event.email } : {}) } };
}

export type SenderOptions = {
  /** The intake address; empty turns sending off */
  url?: string | undefined;
  /** The service token; empty turns sending off */
  token?: string | undefined;
  fetch?: typeof fetch;
  /** Events waiting to be sent. A full queue drops the new event and logs once per drop burst. Default 100 */
  maxQueue?: number;
  timeoutMs?: number;
  log?: (line: string) => void;
};

/**
 * The event sender: a bounded queue drained one request at a time. With no URL or token it does nothing, so a service
 * without the intake token behaves as before. A failed send is logged as one line and the event is dropped (no retry loop).
 */
export function createEventSender({ url, token, fetch: send = globalThis.fetch, maxQueue = 100, timeoutMs = 2000, log = console.error }: SenderOptions): EmitSecurityEvent {
  const queue: (SecurityEvent & { occurredAt: string })[] = [];
  let sending = false;
  let draining: Promise<void> | null = null;
  let dropped = 0;

  const drain = async () => {
    for (let event = queue.shift(); event; event = queue.shift()) {
      sending = true;
      try {
        const res = await send(url!, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
          body: JSON.stringify(event),
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!res.ok) log(failureLine(event.type, `status ${res.status}`));
      } catch (err) {
        log(failureLine(event.type, err instanceof Error ? err.name : 'error'));
      }
      sending = false;
    }
    if (dropped) {
      log(JSON.stringify({ time: new Date().toISOString(), level: 'warn', event: 'security_event_dropped', count: dropped }));
      dropped = 0;
    }
    draining = null;
  };

  const emit = ((event: SecurityEvent) => {
    if (!url || !token) return;
    const queued = { ...capped(event), occurredAt: new Date().toISOString() };
    if (queue.length >= maxQueue) {
      if (!dropped) log(JSON.stringify({ time: queued.occurredAt, level: 'warn', event: 'security_event_dropping', type: event.type }));
      dropped += 1;
      const expendable = event.type === EXPENDABLE ? -1 : queue.findIndex((e) => e.type === EXPENDABLE);
      if (expendable < 0) return;
      queue.splice(expendable, 1);
    }
    queue.push(queued);
    draining ??= drain();
  }) as EmitSecurityEvent;
  emit.idle = async () => {
    while (draining) await draining;
  };
  emit.pending = () => queue.length + (sending ? 1 : 0);
  return emit;
}

const failureLine = (type: string, reason: string) =>
  JSON.stringify({ time: new Date().toISOString(), level: 'warn', event: 'security_event_failed', type, reason });
