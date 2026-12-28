// Rate-limit hits are counted per client IP and sent as one `rate_limit.hit` event per IP per minute, never one per 429
// (shared-security docs/sending-events.md, "Bursts: aggregate before sending").
import type { SecurityEvent } from './security-events.js';

export type RateLimitEvents = {
  /** Counts one 429. */
  hit: (ip: string | null, path: string) => void;
  /** Sends what is counted now. The timer calls it every window. */
  flush: () => void;
  /** Stops the timer and sends what is left. */
  close: () => void;
};

const MAX_IPS = 1000;
const MAX_PATHS = 20;
const MAX_PATH_LENGTH = 100;

export function createRateLimitEvents(emit: (event: SecurityEvent) => void, { windowMs = 60_000 }: { windowMs?: number } = {}): RateLimitEvents {
  let buckets = new Map<string | null, { count: number; paths: Map<string, number> }>();

  const flush = () => {
    const sending = buckets;
    buckets = new Map();
    for (const [ip, { count, paths }] of sending) {
      const topPaths = [...paths].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([path]) => path);
      emit({ type: 'rate_limit.hit', ip, details: { count, window: `${Math.round(windowMs / 1000)}s`, topPaths } });
    }
  };
  const timer = setInterval(flush, windowMs);
  timer.unref();

  return {
    hit(ip, path) {
      // A flood from many addresses must not grow memory without limit: the rest are counted together, without an address.
      const key = buckets.has(ip) || buckets.size < MAX_IPS ? ip : null;
      const bucket = buckets.get(key) ?? { count: 0, paths: new Map<string, number>() };
      buckets.set(key, bucket);
      bucket.count += 1;
      const name = path.slice(0, MAX_PATH_LENGTH);
      if (bucket.paths.has(name) || bucket.paths.size < MAX_PATHS) bucket.paths.set(name, (bucket.paths.get(name) ?? 0) + 1);
    },
    flush,
    close() {
      clearInterval(timer);
      flush();
    },
  };
}
