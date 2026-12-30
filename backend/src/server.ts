import { noReceiversWarning } from './app-events.js';
import { createAiUsageReader } from './ai-usage.js';
import { createSummaryReader } from './app-summaries.js';
import { createApp } from './app.js';
import { createAuth, revokeRemovedUsers, syncRoles } from './auth.js';
import { loadConfig } from './config.js';
import { createPool } from './db.js';
import { pgAvatarStore } from './avatar.js';
import { alertErrorLine, newDeviceWatcher, pgSeenStore, pruneSeen } from './new-device.js';
import { snsConfigFrom, snsSender } from './sns.js';
import { pruneExpired } from './retention.js';
import { closeGracefully, drainEvents } from './shutdown.js';
import { createRateLimitEvents } from './rate-limit-events.js';
import { loadLegal, missingLegal } from './legal.js';
import { createEventSender, signInSecurityEvent } from './security-events.js';
import { consoleSignInLog } from './signin-log.js';

const config = loadConfig();
const pool = createPool(config.databaseUrl);
const countUsers = async () => Number((await pool.query<{ n: string }>('select count(*) as n from "user"')).rows[0]?.n ?? 0);
// The new device alert (#36, #61): sign-ins are remembered always; the alert is published to the
// shared SNS topic once every AWS_ALERT_* key is set.
const sns = snsConfigFrom(process.env);
const send = sns ? snsSender(sns, `New sign-in to ${new URL(config.baseURL).host}`) : null;
console.log(`new sign-in alert: ${send ? 'sns on' : 'off (AWS_ALERT_* keys not set)'}`);
// Security events for shared-security (#112): off until SECURITY_EVENTS_TOKEN is set.
const securityEvent = createEventSender({ url: config.securityEventsUrl, token: config.securityEventsToken });
console.log(`security events: ${config.securityEventsToken ? 'on' : 'off (SECURITY_EVENTS_TOKEN not set)'}`);
const watchDevices = newDeviceWatcher({
  store: pgSeenStore(pool),
  send,
  onError: (err) => console.error(alertErrorLine(err)),
  isOwner: async (userId) => (await pool.query<{ role: string | null }>('select role from "user" where id = $1', [userId])).rows[0]?.role === 'owner',
  onNew: (event, what) => securityEvent({ type: 'sign_in.new_device', userId: event.userId, ip: event.ip, userAgent: event.userAgent, details: { provider: event.provider, newIp: what.newIp, newDevice: what.newDevice } }),
});
const rateLimits = createRateLimitEvents(securityEvent);
// The new-device checks still running, so a shutdown can wait for them.
const alerts = new Set<Promise<unknown>>();
const auth = createAuth({ ...config, securityEvent }, pool, countUsers, (event) => {
  consoleSignInLog(event);
  securityEvent(signInSecurityEvent(event));
  const alert = watchDevices(event).finally(() => alerts.delete(alert));
  alerts.add(alert);
});
const legal = loadLegal();
if (config.mode === 'open' && missingLegal(legal).length) console.warn(`WARNING: AUTH_MODE is open but ${missingLegal(legal).join(', ')} is not set, so the terms and privacy policy show as a draft`);
const noReceivers = noReceiversWarning(config.mode, config.appEventUrls);
if (noReceivers) console.warn(noReceivers);
const app = createApp(auth, { legal, appsDelete: !!config.appEventUrls?.length, baseURL: config.baseURL, rootDomain: config.rootDomain, internalToken: config.internalToken, securityEvent, rateLimits, payments: config.paymentsReader, donateUrl: config.donateUrl, planReader: config.planReader, avatars: pgAvatarStore(pool), appSummaries: Object.keys(config.summaryApps).length ? createSummaryReader({ apps: config.summaryApps }) : undefined, aiUsage: config.aiUsageUrl ? createAiUsageReader({ url: config.aiUsageUrl }) : undefined, ping: async () => void (await pool.query('select 1')) });

console.log(`sign-up mode: ${config.mode}`);
const changedRoles = await syncRoles(auth, config.allowedEmails);
if (changedRoles) console.log(`set the role of ${changedRoles} user(s) from ALLOWED_EMAILS`);
// Only owner-only mode locks users out of the list; in open mode a user outside it is a normal user.
const revoked = config.mode === 'open' ? 0 : await revokeRemovedUsers(auth, config.allowedEmails);
if (revoked) console.log(`signed out ${revoked} user(s) no longer in ALLOWED_EMAILS`);

// Sign-in records are kept 12 months (#138): prune on start and then daily, so a long-running process keeps to it.
const prune = () => pruneSeen(pool).then((n) => n && console.log(`deleted ${n} sign-in record(s) older than 12 months`), (err: unknown) => console.error('pruning sign-in records failed', err));
// Expired sessions, verification rows and old rate-limit rows hold IP addresses and go on the same schedule (#155).
const pruneRows = () =>
  pruneExpired(auth).then(
    ({ sessions, verifications, rateLimits: limits }) => sessions + verifications + limits > 0 && console.log(`deleted ${sessions} expired session(s), ${verifications} expired verification row(s) and ${limits} old rate-limit row(s)`),
    (err: unknown) => console.error('pruning expired rows failed', err),
  );
const daily = () => void Promise.all([prune(), pruneRows()]);
daily();
setInterval(daily, 24 * 60 * 60 * 1000).unref();

const server = app.listen(config.port, () => console.log(`auth http://localhost:${config.port}`));

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    closeGracefully(server, async () => {
      rateLimits.close();
      await drainEvents({ alerts, sender: securityEvent });
      await pool.end();
    }).then(
      () => process.exit(0),
      (err: unknown) => {
        console.error('shutdown failed', err);
        process.exit(1);
      },
    );
  });
}
