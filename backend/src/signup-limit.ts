// Limits on new sign-ups in open mode (#114, project-standards#1326): per client IP per hour and in total per day.
// Counts are in memory (one API container), so a restart clears them (Better Auth's own rate limit is in the database since #33).

export type SignupLimits = { perIpPerHour: number; perDay: number };
export type SignupRefusal = 'ip' | 'day';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

/** Reads SIGNUP_LIMIT_PER_IP_HOUR (default 5) and SIGNUP_LIMIT_PER_DAY (default 200). 0 turns a limit off; anything else that is not a whole number is an error. */
export function parseSignupLimits(env: NodeJS.ProcessEnv): SignupLimits {
  const read = (key: string, fallback: number) => {
    const raw = env[key]?.trim();
    if (!raw) return fallback;
    if (!/^\d{1,6}$/.test(raw)) throw new Error(`${key} must be a whole number, got "${raw}"`);
    return Number(raw);
  };
  return { perIpPerHour: read('SIGNUP_LIMIT_PER_IP_HOUR', 5), perDay: read('SIGNUP_LIMIT_PER_DAY', 200) };
}

/**
 * Counts sign-ups. `take(ip)` returns null and counts the sign-up, or says which limit was reached (and counts nothing).
 * A sign-up without a known IP counts only against the day.
 */
export function createSignupLimiter({ perIpPerHour, perDay }: SignupLimits, now: () => number = Date.now) {
  const byIp = new Map<string, number[]>();
  let day: number[] = [];

  const recent = (times: number[], window: number, at: number) => times.filter((t) => at - t < window);

  return {
    take(ip: string | null): SignupRefusal | null {
      const at = now();
      day = recent(day, DAY, at);
      if (perDay > 0 && day.length >= perDay) return 'day';
      let mine: number[] = [];
      if (ip) {
        mine = recent(byIp.get(ip) ?? [], HOUR, at);
        if (perIpPerHour > 0 && mine.length >= perIpPerHour) return 'ip';
      }
      day.push(at);
      if (ip) byIp.set(ip, [...mine, at]);
      // Forget addresses that have no sign-up in the last hour, so the map cannot grow without bound.
      if (byIp.size > 10_000) for (const [key, times] of byIp) if (!recent(times, HOUR, at).length) byIp.delete(key);
      return null;
    },
  };
}
