import { type AppSummaryTarget, parseSummaryApps } from './app-summaries.js';
import type { AuthConfig } from './auth.js';
import { createPaymentsReader, type PaymentsReader } from './billing-payments.js';
import { createPlanReader } from './plan-reader.js';
import { parseAllowedEmails, parseAuthMode } from './rules.js';
import { parseSignupLimits } from './signup-limit.js';

const required = (env: NodeJS.ProcessEnv, key: string): string => {
  const value = env[key];
  if (!value) throw new Error(`${key} is not set (see .env.example)`);
  return value;
};

/** Reads the service settings from the environment. Every key is listed in .env.example. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AuthConfig & { databaseUrl: string; port: number; securityEventsUrl: string; securityEventsToken: string | undefined; aiUsageUrl: string; summaryApps: Record<string, AppSummaryTarget>; paymentsReader: PaymentsReader | undefined; donateUrl: string } {
  const allowedEmails = parseAllowedEmails(env.ALLOWED_EMAILS);
  if (!allowedEmails.length) throw new Error('ALLOWED_EMAILS is empty, so nobody could sign in');
  return {
    baseURL: required(env, 'BETTER_AUTH_URL'),
    rootDomain: required(env, 'ROOT_DOMAIN'),
    secret: required(env, 'BETTER_AUTH_SECRET'),
    allowedEmails,
    mode: parseAuthMode(env.AUTH_MODE),
    signupLimits: parseSignupLimits(env),
    appEventUrls: (env.APP_EVENT_URLS ?? '').split(',').map((u) => u.trim()).filter(Boolean),
    appEventSecret: env.APP_EVENT_SECRET ?? '',
    internalToken: env.INTERNAL_API_TOKEN || undefined,
    planReader: env.BILLING_API_TOKEN ? createPlanReader({ url: env.BILLING_PLANS_URL || 'http://shared-billing-api:3118/internal/plans', token: env.BILLING_API_TOKEN }) : undefined,
    paymentsReader: env.BILLING_API_TOKEN ? createPaymentsReader({ url: env.BILLING_PAYMENTS_URL || 'http://shared-billing-api:3118/internal/payments', token: env.BILLING_API_TOKEN }) : undefined,
    donateUrl: env.BILLING_DONATE_URL || 'https://billing.daysofme.com/donate',
    securityEventsUrl: env.SECURITY_EVENTS_URL || 'http://shared-security-api:3118/events',
    securityEventsToken: env.SECURITY_EVENTS_TOKEN || undefined,
    summaryApps: parseSummaryApps(env.ME_SUMMARY_APPS),
    aiUsageUrl: env.AI_USAGE_URL || 'http://shared-ai-api:3111/api/chat/usage',
    github: { clientId: required(env, 'GITHUB_CLIENT_ID'), clientSecret: required(env, 'GITHUB_CLIENT_SECRET') },
    google: { clientId: required(env, 'GOOGLE_CLIENT_ID'), clientSecret: required(env, 'GOOGLE_CLIENT_SECRET') },
    production: env.NODE_ENV === 'production',
    databaseUrl: required(env, 'DATABASE_URL'),
    port: Number(env.PORT ?? 3110),
  };
}
