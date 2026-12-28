// The display names and modes of the daysofme apps, by subdomain. Copied from `displayName`, `service.subdomain` and
// `auth.mode` (absent means open) in sirloinbh/project-standards registry/projects.json (`projects` and `sites`); add a line here when one is added there.
type AppMode = 'open' | 'owner-only';
// `sensitive` marks the apps that hold health or body data: they also need the sensitive-data consent (#103).
const APPS: Record<string, { name: string; mode: AppMode; sensitive?: true }> = {
  'workout-memo': { name: 'FORM · My Workout Log', mode: 'owner-only', sensitive: true },
  'study-log': { name: 'Study Log', mode: 'open' },
  'health-log': { name: 'Diet, Sleep and Health Log', mode: 'owner-only', sensitive: true },
  'life-journal': { name: 'Life Journal', mode: 'open' },
  'money-ledger': { name: 'Ledger, Assets, Mock Trading', mode: 'open' },
  'cert-manager': { name: 'Cert Manager', mode: 'open' },
  'plan-routine': { name: 'Plan · Practice · Routine · Feedback', mode: 'open' },
  'dev-career-portfolio': { name: 'Dev Career Portfolio', mode: 'open' },
  'mock-trading': { name: 'Mock Trading', mode: 'open' },
  'news-digest': { name: 'News Digest', mode: 'open' },
  'home': { name: 'Home', mode: 'open' },
  'job-hunt': { name: 'Job Hunt', mode: 'open' },
  // A site, not an app (registry `sites`): the private study notes of sirloinbh/develop-skill (#147).
  'wiki': { name: 'Study Notes Wiki', mode: 'owner-only' },
};

// Shared services that check sessions under their own name. They are not apps of the registry's list above, and are open.
const SERVICES: Record<string, string> = { ai: 'AI', billing: 'Billing' };

/** The display name of a registered app or service, or the subdomain itself for an unknown one. */
export const appName = (app: string): string => APPS[app]?.name ?? SERVICES[app] ?? app;

/** The mode of a registered app (its `auth.mode`); an unknown name is open, as in the registry. */
export const appMode = (app: string | undefined): AppMode => APPS[app ?? '']?.mode ?? 'open';

/** True for an app that needs the sensitive-data consent. */
export const appSensitive = (app: string | undefined): boolean => APPS[app ?? '']?.sensitive === true;

/** The mode of the app a return address belongs to; the address must be HTTPS under a registered app subdomain. */
export function returnMode(returnTo: string): AppMode {
  try {
    return appMode(new URL(returnTo).hostname.split('.')[0]);
  } catch {
    return 'open';
  }
}

/**
 * Names the place a sign-in returns to: the app's display name for a known app subdomain, otherwise the host.
 * `ownOrigin` is this service, whose pages are named "your account".
 */
export function returnName(returnTo: string, ownOrigin: string): string {
  let url: URL;
  try {
    url = new URL(returnTo);
  } catch {
    return 'your account';
  }
  if (url.origin === new URL(ownOrigin).origin) return 'your account';
  const sub = url.hostname.split('.')[0] ?? '';
  return APPS[sub]?.name ?? SERVICES[sub] ?? url.hostname;
}
