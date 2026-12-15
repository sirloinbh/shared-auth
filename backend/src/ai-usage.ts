// The user's AI usage for the account center (#1602). shared-ai answers GET /api/chat/usage for the signed-in user of the
// cookie it receives, so this service forwards the user's own session cookies (and nothing else) over the private network:
// a user can only ever see their own usage, and no extra secret is needed. If shared-ai does not answer, the section says so.

export type AiUsage = { month: string; tokensUsed: number; tokenLimit: number | null };

/** Reads the usage for the user of `cookieHeader`, or null when shared-ai is off, unreachable or answers something unexpected. */
export type AiUsageReader = (cookieHeader: string | undefined) => Promise<AiUsage | null>;

const SESSION_COOKIES = ['sirloinbh.session_token', 'sirloinbh.session_data'];

/** Keeps only the shared session cookies from a Cookie header ("__Secure-" names included). */
export function sessionCookies(header: string | undefined): string {
  return (header ?? '')
    .split(';')
    .map((part) => part.trim())
    .filter((part) => SESSION_COOKIES.includes(part.slice(0, part.indexOf('=')).replace(/^__Secure-/, '')))
    .join('; ');
}

export function createAiUsageReader({ url, fetch: doFetch = globalThis.fetch, timeoutMs = 2_000 }: { url: string; fetch?: typeof fetch; timeoutMs?: number }): AiUsageReader {
  return async (cookieHeader) => {
    const cookie = sessionCookies(cookieHeader);
    if (!cookie) return null;
    try {
      const response = await doFetch(url, { headers: { cookie, accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) });
      if (!response.ok) return null;
      const body = (await response.json()) as { month?: unknown; tokensUsed?: unknown; tokenLimit?: unknown };
      if (typeof body.month !== 'string' || typeof body.tokensUsed !== 'number' || !Number.isFinite(body.tokensUsed)) return null;
      const limit = typeof body.tokenLimit === 'number' && Number.isFinite(body.tokenLimit) ? body.tokenLimit : null;
      return { month: body.month, tokensUsed: body.tokensUsed, tokenLimit: limit };
    } catch {
      return null;
    }
  };
}
