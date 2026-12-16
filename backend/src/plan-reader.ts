// The user's current plan from shared-billing (#1625, ADR-0033 section 4). The session carries `plan` so apps read one
// field and never call billing. shared-billing answers GET <url>/<userId> over the private network with a service token.
// Answers are cached for a short time (the sign-in check of every app request would otherwise hit billing each time), and
// when billing is off, down or answers something unexpected the plan is `free`: billing never blocks a sign-in.

export type PlanReader = (userId: string) => Promise<string>;

export const FREE_PLAN = 'free';
const PLAN_NAME = /^[a-z][a-z0-9_-]{0,31}$/;

export type PlanReaderOptions = {
  /** shared-billing's plans address, for example http://shared-billing-api:3118/internal/plans */
  url: string;
  token: string;
  fetch?: typeof fetch;
  /** How long a good answer is kept. Default 15 s: with auth-client's 30 s check cache a plan change shows within a minute */
  ttlMs?: number;
  /** How long `free` is kept after a failure, so a down billing service is not called on every request. Default 10 s */
  failTtlMs?: number;
  timeoutMs?: number;
  maxEntries?: number;
  now?: () => number;
};

export function createPlanReader({ url, token, fetch: doFetch = globalThis.fetch, ttlMs = 15_000, failTtlMs = 10_000, timeoutMs = 1_500, maxEntries = 5_000, now = Date.now }: PlanReaderOptions): PlanReader {
  const cache = new Map<string, { plan: string; until: number }>();
  const inflight = new Map<string, Promise<string>>();

  const remember = (userId: string, plan: string, ttl: number) => {
    if (cache.size >= maxEntries) cache.clear();
    cache.set(userId, { plan, until: now() + ttl });
    return plan;
  };

  const fetchPlan = async (userId: string) => {
    try {
      const response = await doFetch(`${url.replace(/\/+$/, '')}/${encodeURIComponent(userId)}`, { headers: { authorization: `Bearer ${token}`, accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) });
      if (!response.ok) return remember(userId, FREE_PLAN, failTtlMs);
      const body = (await response.json()) as { plan?: unknown };
      return typeof body.plan === 'string' && PLAN_NAME.test(body.plan) ? remember(userId, body.plan, ttlMs) : remember(userId, FREE_PLAN, failTtlMs);
    } catch {
      return remember(userId, FREE_PLAN, failTtlMs);
    }
  };

  return async (userId) => {
    const hit = cache.get(userId);
    if (hit && hit.until > now()) return hit.plan;
    // Concurrent checks of one user share one request.
    let pending = inflight.get(userId);
    if (!pending) {
      pending = fetchPlan(userId).finally(() => inflight.delete(userId));
      inflight.set(userId, pending);
    }
    return pending;
  };
}
