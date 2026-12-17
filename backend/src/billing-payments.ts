// The user's donations for the account center (#1628, ADR-0034). shared-billing answers GET <url>?user=<id> with the user's
// payments and their refunds over the private network with the read token (the same BILLING_API_TOKEN as the plan lookup).
// The user id comes from the session, never from the request, so a user can only ever see their own payments. A receipt link
// is kept only if it is https. When billing is off or does not answer, the page says so instead of failing.

export type PaymentLine = { id: string; createdAt: string; amount: number; status: string; refunded: number; receiptUrl: string | null };
export type PaymentsReader = (userId: string) => Promise<PaymentLine[] | null>;

export function createPaymentsReader({ url, token, fetch: doFetch = globalThis.fetch, timeoutMs = 2_000 }: { url: string; token: string; fetch?: typeof fetch; timeoutMs?: number }): PaymentsReader {
  return async (userId) => {
    try {
      const response = await doFetch(`${url}?user=${encodeURIComponent(userId)}&limit=50`, { headers: { authorization: `Bearer ${token}`, accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) });
      if (!response.ok) return null;
      const body = (await response.json()) as { payments?: unknown };
      if (!Array.isArray(body.payments)) return null;
      const lines: PaymentLine[] = [];
      for (const raw of body.payments as Record<string, unknown>[]) {
        // Billing returns only this user's rows; a row of another user is dropped anyway.
        if (typeof raw.id !== 'string' || raw.userId !== userId || typeof raw.amount !== 'number' || !Number.isInteger(raw.amount) || typeof raw.status !== 'string' || typeof raw.createdAt !== 'string' || Number.isNaN(Date.parse(raw.createdAt))) continue;
        const refunds = Array.isArray(raw.refunds) ? (raw.refunds as { amount?: unknown; status?: unknown }[]) : [];
        const refunded = refunds.filter((r) => r.status === 'succeeded' && typeof r.amount === 'number').reduce((sum, r) => sum + (r.amount as number), 0);
        const receiptUrl = typeof raw.receiptUrl === 'string' && raw.receiptUrl.startsWith('https://') ? raw.receiptUrl : null;
        lines.push({ id: raw.id, createdAt: new Date(raw.createdAt).toISOString(), amount: raw.amount, status: raw.status, refunded, receiptUrl });
      }
      return lines;
    } catch {
      return null;
    }
  };
}
