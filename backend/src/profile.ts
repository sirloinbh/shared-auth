// The editable profile (#110): display name, time zone and locale. Apps receive them in the session.

export const DEFAULT_TIME_ZONE = 'Asia/Seoul';
export const DEFAULT_LOCALE = 'ko';

/**
 * True for a zone name the runtime can format, also one that `Intl.supportedValuesOf` leaves out (UTC, Asia/Kolkata) (#160).
 * An offset such as +09:00 is not a name: it knows no daylight saving time, and not every app's database reads it the same way.
 */
export function isTimeZone(zone: string): boolean {
  if (!/^[A-Za-z]/.test(zone)) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

export type ProfileInput = { name?: unknown; timeZone?: unknown; locale?: unknown; removeImage?: unknown };
export type ProfileUpdate = { name?: string; timeZone?: string; locale?: string; image?: null };

/** Validates the form. Returns the fields to save, or the message to show. Unknown fields are ignored. */
export function checkProfile(input: ProfileInput): { update: ProfileUpdate } | { problem: string } {
  const update: ProfileUpdate = {};
  if (input.name !== undefined) {
    const name = typeof input.name === 'string' ? input.name.trim().replace(/\s+/g, ' ') : '';
    // Letters, digits, spaces and common punctuation; no control characters.
    if (!name || name.length > 60 || /\p{C}/u.test(name)) return { problem: 'Use a name of 1 to 60 characters.' };
    update.name = name;
  }
  if (input.timeZone !== undefined) {
    const zone = typeof input.timeZone === 'string' ? input.timeZone : '';
    if (!isTimeZone(zone)) return { problem: 'Use a time zone name such as Asia/Seoul or UTC.' };
    update.timeZone = zone;
  }
  if (input.locale !== undefined) {
    const locale = typeof input.locale === 'string' ? input.locale : '';
    try {
      const [canonical] = Intl.getCanonicalLocales(locale);
      if (!canonical || locale.length > 35) throw new RangeError('empty');
      update.locale = canonical;
    } catch {
      return { problem: 'Use a language tag such as ko or en-US.' };
    }
  }
  if (input.removeImage === true) update.image = null;
  return Object.keys(update).length ? { update } : { problem: 'Nothing to change.' };
}
