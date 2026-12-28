// The daysofme apps, by subdomain. The list (display name, mode, sensitive) is generated from the registry in
// sirloinbh/project-standards; `sensitive` apps hold health or body data and also need the sensitive-data consent (#103).
import { APPS } from './apps.generated.js';

type AppMode = 'open' | 'owner-only';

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
