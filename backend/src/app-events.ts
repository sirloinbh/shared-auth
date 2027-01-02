// Tells the apps that a user was deleted (#97), so each app can remove that user's data. The apps and
// shared-auth share the private Docker network; the call carries a shared secret and is best effort.

import type { AuthMode } from './rules.js';

export type AppEventConfig = { urls: string[]; secret: string };

export type AppEvent = { event: 'user.deleted'; userId: string; at: string };

/** One line for a failed delivery: the app address host and the HTTP status or error name, never the secret or the body. */
export type DeliveryFailure = { url: string; reason: string };

/**
 * Posts `user.deleted` to every configured app address. A failure never blocks the deletion: it is
 * returned so the caller can log it, and the app can still clean up by checking its users against
 * the sessions it sees.
 */
export async function notifyUserDeleted(
  { urls, secret }: AppEventConfig,
  userId: string,
  send: typeof fetch = fetch,
  now: () => Date = () => new Date(),
): Promise<DeliveryFailure[]> {
  const body: AppEvent = { event: 'user.deleted', userId, at: now().toISOString() };
  const failures: DeliveryFailure[] = [];
  await Promise.all(
    urls.map(async (url) => {
      try {
        const res = await send(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...(secret ? { authorization: `Bearer ${secret}` } : {}) },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(5000),
        });
        if (!res.ok) failures.push({ url: hostOf(url), reason: `status ${res.status}` });
      } catch (err) {
        failures.push({ url: hostOf(url), reason: err instanceof Error ? err.name : 'error' });
      }
    }),
  );
  return failures;
}

/** The start log line for open sign-up without a receiver (#151): users could delete their account, and their app data would stay. */
export function noReceiversWarning(mode: AuthMode | undefined, urls: string[] = []): string | null {
  return mode === 'open' && !urls.length ? 'WARNING: AUTH_MODE is open but APP_EVENT_URLS is empty, so deleting an account leaves its data in the apps' : null;
}

const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return 'invalid-url';
  }
};
