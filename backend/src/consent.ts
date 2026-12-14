// The consent gate (ADR-0033, #103): a user must accept the current terms and privacy policy before any app answers,
// and may separately accept the use of sensitive data (health and body data).
import type { BetterAuthPlugin } from 'better-auth';

/**
 * The version of the terms and the privacy policy that users accept. Raise it when either text changes
 * (project-standards#1323): every user without a consent record for the new version is asked again.
 */
export const CONSENT_VERSION = '2026-12-15';

/** The documents a consent record can name. */
export const DOCUMENTS = ['terms', 'privacy', 'sensitive'] as const;
export type ConsentDocument = (typeof DOCUMENTS)[number];

/** What an app's session check is told when the gate is closed. */
export type GateError = 'consent_required' | 'sensitive_consent_required';

type GateUser = { role?: string | null; consentVersion?: string | null; sensitiveConsent?: string | null };

/**
 * Why an app must not answer this user, or null. The owner is exempt (the owner wrote the policy and uses the
 * apps before sign-up opens). `sensitive` marks an app that holds health or body data: it also needs the
 * separate sensitive-data consent, so withdrawing it hides that app.
 */
export function gateProblem(user: GateUser, app: { sensitive: boolean }, version = CONSENT_VERSION): GateError | null {
  if (user.role === 'owner') return null;
  if (user.consentVersion !== version) return 'consent_required';
  if (app.sensitive && user.sensitiveConsent !== version) return 'sensitive_consent_required';
  return null;
}

/**
 * Better Auth plugin that adds the `consent` table: one row per accepted document and version, with the time and
 * the IP address, kept as the record the law asks for. A withdrawal sets withdrawnAt; rows are never deleted
 * except with the user (cascade).
 */
export const consentTable = {
  id: 'consent',
  schema: {
    consent: {
      fields: {
        userId: { type: 'string', required: true, references: { model: 'user', field: 'id', onDelete: 'cascade' } },
        document: { type: 'string', required: true },
        version: { type: 'string', required: true },
        acceptedAt: { type: 'date', required: true },
        ip: { type: 'string', required: false },
        withdrawnAt: { type: 'date', required: false },
      },
    },
  },
} satisfies BetterAuthPlugin;

export type ConsentRow = { id: string; userId: string; document: ConsentDocument; version: string; acceptedAt: Date; ip?: string | null; withdrawnAt?: Date | null };
