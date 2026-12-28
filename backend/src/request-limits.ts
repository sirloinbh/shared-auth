// Request limits for the routes outside /api/auth, which Better Auth's rate limit does not cover. They share the database
// pool that every app's session check uses. Counts are in memory (a restart clears them), in fixed windows.

/** Requests per minute. `account` and `avatar` read the database; `page` is for the pages that read little. */
export const PAGE_LIMITS = { account: 60, avatar: 120, page: 300 } as const;
/** Saved consent choices per user. Each change writes records that are kept. */
export const CONSENT_LIMIT = { max: 10, windowMs: 60 * 60_000 } as const;

const MAX_KEYS = 10_000;

/** Counts a request for a key. Returns 0 while it is within the limit, otherwise the seconds until the window ends. */
export type Limiter = (key: string) => number;

export function createLimiter({ max, windowMs = 60_000, maxKeys = MAX_KEYS, now = Date.now }: { max: number; windowMs?: number; maxKeys?: number; now?: () => number }): Limiter {
  const windows = new Map<string, { count: number; until: number }>();
  return (key) => {
    const time = now();
    let window = windows.get(key);
    if (!window || window.until <= time) {
      windows.delete(key);
      // The map stays bounded: the oldest window makes room.
      if (windows.size >= maxKeys) windows.delete(windows.keys().next().value!);
      window = { count: 0, until: time + windowMs };
      windows.set(key, window);
    }
    window.count += 1;
    return window.count > max ? Math.ceil((window.until - time) / 1000) : 0;
  };
}
