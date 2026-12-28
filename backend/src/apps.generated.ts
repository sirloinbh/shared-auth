// Managed file. Generated from registry/projects.json in sirloinbh/project-standards. Do not edit here; change the registry.
// The display name and access mode of each app, by subdomain. `sensitive` apps also need the sensitive-data consent.
export const APPS: Readonly<Record<string, { name: string; mode: 'open' | 'owner-only'; sensitive?: true }>> = {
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
  'wiki': { name: 'Study Notes Wiki', mode: 'owner-only' },
};
