// Alerts the owner when a sign-in comes from an IP or a device not seen before (#36).
// Every successful sign-in (#33) is remembered, also while no alert channel is set, so turning the
// alert on later does not report every device the owner already uses.
import { createHash } from 'node:crypto';
import type pg from 'pg';
import type { SignInEvent } from './signin-log.js';

export type SeenKind = 'ip' | 'device';

/** Remembers what a user signed in from, and when it was last used. remember() returns true the first time it sees a value. */
export type SeenStore = { remember: (userId: string, kind: SeenKind, valueHash: string) => Promise<boolean> };

/** Sends one alert text to the owner. */
export type AlertSender = (text: string) => Promise<void>;

/**
 * A browser update changes the version numbers in the user agent, not the device, so they are dropped:
 * "Mozilla/5.0 (Windows NT 10.0) Chrome/131.0.0.0" and ".../132.0.0.0" are one device.
 */
export function deviceOf(userAgent: string | null): string | null {
  return userAgent ? userAgent.replace(/\d+(?:[._]\d+)*/g, '#').trim() : null;
}

/** Values are stored only as hashes: the table says "seen before", not where the owner was. */
const hash = (kind: SeenKind, value: string) => createHash('sha256').update(`${kind}\n${value}`).digest('hex');

export function memorySeenStore(): SeenStore {
  const seen = new Set<string>();
  return {
    remember: async (userId, kind, valueHash) => {
      const key = `${userId}\n${kind}\n${valueHash}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    },
  };
}

export const SEEN_TABLE_SQL = `create table if not exists sign_in_seen (
  user_id text not null,
  kind text not null,
  value_hash text not null,
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  primary key (user_id, kind, value_hash),
  constraint sign_in_seen_user_id_fkey foreign key (user_id) references "user" (id) on delete cascade
)`;

/** Months the privacy policy says security records are kept (pages.ts). */
export const SEEN_RETENTION_DAYS = 365;

/**
 * For a table made before the foreign key existed (#138): drops the rows of users that no longer exist,
 * then adds the key, so deleting an account deletes its rows. Safe to run on every migration.
 */
export const SEEN_FK_SQL = `do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'sign_in_seen_user_id_fkey') then
    delete from sign_in_seen where user_id not in (select id from "user");
    alter table sign_in_seen add constraint sign_in_seen_user_id_fkey foreign key (user_id) references "user" (id) on delete cascade;
  end if;
end $$`;

/**
 * For a table made before last_seen existed (#157): adds the column and fills it from first_seen, the only use known. The
 * default is set last, so a row written by the previous version of the service during the deploy gets the current time.
 */
export const SEEN_LAST_SQL = `do $$ begin
  if not exists (select 1 from pg_attribute where attrelid = 'sign_in_seen'::regclass and attname = 'last_seen' and not attisdropped) then
    alter table sign_in_seen add column last_seen timestamptz;
    update sign_in_seen set last_seen = first_seen;
    alter table sign_in_seen alter column last_seen set default now(), alter column last_seen set not null;
  end if;
end $$`;

/** Deletes rows not used within the retention period (#157: a device in regular use stays known). Returns how many were deleted. */
export async function pruneSeen(pool: Pick<pg.Pool, 'query'>): Promise<number> {
  const r = await pool.query('delete from sign_in_seen where last_seen < now() - make_interval(days => $1)', [SEEN_RETENTION_DAYS]);
  return r.rowCount ?? 0;
}

export function pgSeenStore(pool: Pick<pg.Pool, 'query'>): SeenStore {
  return {
    remember: async (userId, kind, valueHash) => {
      // A new row gets the same now() in both columns; a known one keeps its first_seen.
      const r = await pool.query<{ first: boolean }>(
        'insert into sign_in_seen (user_id, kind, value_hash) values ($1, $2, $3) on conflict (user_id, kind, value_hash) do update set last_seen = now() returning first_seen = last_seen as first',
        [userId, kind, valueHash],
      );
      return r.rows[0]?.first === true;
    },
  };
}

/** The alert text: what is new, the provider, the IP, and the user agent. No email, token, or cookie. */
export function alertText(event: SignInEvent, newIp: boolean, newDevice: boolean, now = new Date()): string {
  const what = [newIp && 'IP', newDevice && 'device'].filter(Boolean).join(' and ');
  return `Sign-in from a new ${what}: ${event.provider}, IP ${event.ip ?? 'unknown'}, ${(event.userAgent ?? 'no user agent').slice(0, 200)}, at ${now.toISOString()}`;
}

/**
 * Returns the listener for sign-in events. A success from an IP or device the user has not used before
 * sends one alert when send is set (null: the alert is off, and sign-ins are only remembered) and, when
 * isOwner is given, the user is an owner.
 * The sign-in itself never waits for, or fails with, the alert.
 */
export function newDeviceWatcher({ store, send, onError, onNew, isOwner }: { store: SeenStore; send: AlertSender | null; onError: (err: unknown) => void; isOwner?: (userId: string) => Promise<boolean>; onNew?: (event: SignInEvent, what: { newIp: boolean; newDevice: boolean }) => void }) {
  return async (event: SignInEvent): Promise<void> => {
    if (event.outcome !== 'success' || !event.userId) return;
    try {
      const device = deviceOf(event.userAgent);
      const newIp = event.ip ? await store.remember(event.userId, 'ip', hash('ip', event.ip)) : false;
      const newDevice = device ? await store.remember(event.userId, 'device', hash('device', device)) : false;
      if (newIp || newDevice) onNew?.(event, { newIp, newDevice });
      // In open mode every sign-up is a new IP and device; only the owner's own sign-ins are worth an alert (#137).
      if (send && (newIp || newDevice) && (!isOwner || (await isOwner(event.userId)))) await send(alertText(event, newIp, newDevice));
    } catch (err) {
      onError(err);
    }
  };
}

/** The error line for a failed alert, in the shape the daily report counts ("level":"error"). */
export function alertErrorLine(err: unknown, now = new Date()): string {
  const error = err instanceof Error ? err.message : String(err);
  return JSON.stringify({ time: now.toISOString(), level: 'error', event: 'sign_in_alert_failed', message: 'The new sign-in alert could not be sent', error: error.slice(0, 200) });
}
