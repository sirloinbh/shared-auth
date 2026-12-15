// "My apps" in the account center (#1601): what each app keeps about the signed-in user, as numbers only. Every app that
// has the standard summary route (project-standards docs/me-summary.md) answers GET /internal/users/:userId/summary with
// its own bearer token over the private network. Apps that are off, slow or answer something unexpected are skipped, so one
// app never blocks the page (a 2 s timeout, all asked at once).

export type AppSummaryTarget = { url: string; token: string };
export type AppUsage = { app: string; total: number; lastActivityAt: string | null };
export type AppSummariesReader = (userId: string) => Promise<AppUsage[]>;

const APP_NAME = /^[a-z0-9-]+$/;

/**
 * Reads ME_SUMMARY_APPS: a JSON object `{ "<app>": { "url": "http://<app>-api:<port>", "token": "..." } }`. Entries that are not
 * well formed are left out; no value or invalid JSON means no app is asked.
 */
export function parseSummaryApps(raw: string | undefined): Record<string, AppSummaryTarget> {
  if (!raw) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  const apps: Record<string, AppSummaryTarget> = {};
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return apps;
  for (const [name, value] of Object.entries(parsed)) {
    const { url, token } = (value ?? {}) as { url?: unknown; token?: unknown };
    if (APP_NAME.test(name) && typeof url === 'string' && /^https?:\/\//.test(url) && typeof token === 'string' && token) apps[name] = { url: url.replace(/\/+$/, ''), token };
  }
  return apps;
}

export function createSummaryReader({ apps, fetch: doFetch = globalThis.fetch, timeoutMs = 2_000 }: { apps: Record<string, AppSummaryTarget>; fetch?: typeof fetch; timeoutMs?: number }): AppSummariesReader {
  return async (userId) => {
    const results = await Promise.all(
      Object.entries(apps).map(async ([app, { url, token }]): Promise<AppUsage | null> => {
        try {
          const response = await doFetch(`${url}/internal/users/${encodeURIComponent(userId)}/summary`, { headers: { authorization: `Bearer ${token}`, accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) });
          if (!response.ok) return null;
          const body = (await response.json()) as { total?: unknown; lastActivityAt?: unknown };
          if (typeof body.total !== 'number' || !Number.isFinite(body.total) || body.total < 0) return null;
          const last = typeof body.lastActivityAt === 'string' && !Number.isNaN(Date.parse(body.lastActivityAt)) ? new Date(body.lastActivityAt).toISOString() : null;
          return { app, total: body.total, lastActivityAt: last };
        } catch {
          return null;
        }
      }),
    );
    return results.filter((r): r is AppUsage => r !== null);
  };
}
