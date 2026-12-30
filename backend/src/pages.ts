import type { AiUsage } from './ai-usage.js';
import type { PaymentLine } from './billing-payments.js';
import type { AppUsage } from './app-summaries.js';
import { appName } from './apps.js';
import { CONSENT_VERSION } from './consent.js';
import { type LegalInfo, missingLegal } from './legal.js';
import { DEFAULT_TIME_ZONE, isTimeZone } from './profile.js';

// The three pages people see: sign in, account (link the other provider, manage passkeys), sign out.
// Plain HTML; the stylesheet and scripts are files of their own (/assets/pages.css, /assets/pages.js,
// /assets/passkey.js), so the Content-Security-Policy allows no inline code (#38). The buttons call Better Auth's endpoints.

// Provider marks as inline SVG, unaltered: the GitHub mark (Octicons mark-github) in the text color,
// and the four-color Google "G" (Google sign-in branding guidelines).
const GITHUB_MARK = `<svg class="mark" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path fill="currentColor" d="M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0 0-.67-.22-2.2.82-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16 1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61.55-2.33-.66-.15-.24-.6-.83-1.23-.82-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z"/></svg>`;
const GOOGLE_MARK = `<svg class="mark" viewBox="0 0 48 48" aria-hidden="true" focusable="false"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>`;
// The passkey mark: Lucide "key-round" (lucide-static 0.460.0, ISC license, (c) Lucide Contributors), drawn in the text color.
const KEY_MARK = `<svg class="mark" viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z"/><circle cx="16.5" cy="7.5" r=".5" fill="currentColor"/></svg>`;

const PROVIDERS = [
  { id: 'github', label: 'GitHub', mark: GITHUB_MARK },
  { id: 'google', label: 'Google', mark: GOOGLE_MARK },
] as const;

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The centered card every page uses: the service name above, the page content and an error line, a note below, and the scripts it loads. */
function layout(title: string, card: string, note: string, error = '', scripts: string[] = ['/assets/pages.js'], wide = false): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="referrer" content="same-origin" />
<title>${escape(title)} · daysofme</title>
<link rel="stylesheet" href="/assets/pages.css" />
</head>
<body>
<main${wide ? ' class="wide"' : ''}>
<p class="brand">daysofme</p>
<section class="card">
${card}
<p id="error" class="error" role="alert">${escape(error)}</p>
</section>
<p class="note">${note}</p>
</main>
${scripts.map((src) => `<script src="${src}"></script>`).join('\n')}
</body>
</html>`;
}

// /assets/pages.js: the helpers all three scripts use (it is loaded first), and the buttons: each posts JSON to its endpoint
// and follows the provider URL it returns. What a failed action says appears in the section of its control (#159).
export const SCRIPT = `const GENERIC = 'Something went wrong. Try again.';
const showError = (control, message) => {
  const part = control.closest('.part');
  const line = (part && part.querySelector('.error')) || document.querySelector('#error');
  line.textContent = message;
  line.scrollIntoView({ block: 'nearest' });
};
// Runs one action: the control is off while it runs and on again when it fails, whatever the reason.
const run = async (control, work) => {
  for (const line of document.querySelectorAll('.error')) line.textContent = '';
  control.disabled = true;
  try {
    await work();
  } catch (e) {
    control.disabled = false;
    showError(control, (e && e.message) || GENERIC);
  }
};
const request = async (url, init) => {
  let r;
  try {
    r = await fetch(url, { credentials: 'same-origin', ...init });
  } catch {
    throw new Error('The sign-in service could not be reached. Check your connection and try again.');
  }
  return { ok: r.ok, data: await r.json().catch(() => ({})) };
};
const postJson = (url, body) => request(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
// An address that differs from this page only by its #part does not load the page again, so it is reloaded. The control is
// turned on first, because Firefox keeps a control's state over a reload.
const leave = (control, url) => {
  const target = new URL(url, location.href);
  location.assign(url);
  if (!target.hash || target.href.split('#')[0] !== location.href.split('#')[0]) return;
  control.disabled = false;
  location.reload();
};
for (const b of document.querySelectorAll('button[data-endpoint]')) {
  b.addEventListener('click', () => {
    if (b.dataset.confirm && !confirm(b.dataset.confirm)) return;
    return run(b, async () => {
      const { ok, data } = await postJson(b.dataset.endpoint, JSON.parse(b.dataset.body));
      const next = ok && (data.url || b.dataset.done);
      if (!next) throw new Error(data.code === 'SESSION_NOT_FRESH' || data.code === 'SESSION_EXPIRED' ? 'Sign in again: this needs a sign-in from the last day.' : data.message || GENERIC);
      leave(b, next);
    });
  });
}
// An error the server put in a section (a failed link) may be below the screen.
const shown = document.querySelector('.part .error:not(:empty)');
if (shown) shown.scrollIntoView({ block: 'center' });
`;

// /assets/forms.js saves forms (#110): a form with data-endpoint posts its fields as JSON. It uses the helpers of pages.js.
export const FORM_SCRIPT = `for (const f of document.querySelectorAll('form[data-endpoint]')) {
  f.addEventListener('submit', (e) => {
    e.preventDefault();
    const submit = f.querySelector('button[type=submit]');
    return run(submit, async () => {
      const { ok, data } = await postJson(f.dataset.endpoint, Object.fromEntries(new FormData(f)));
      if (!ok) throw new Error(data.message || GENERIC);
      leave(submit, f.dataset.done || location.pathname);
    });
  });
}
// A file input with data-upload sends the chosen file as the raw body (the profile image, #1649).
for (const input of document.querySelectorAll('input[type=file][data-upload]')) {
  input.addEventListener('change', () => {
    const file = input.files[0];
    if (!file) return;
    return run(input, async () => {
      const { ok, data } = await request(input.dataset.upload, { method: 'POST', headers: { 'content-type': file.type || 'application/octet-stream' }, body: file });
      // Emptied either way, so choosing the same file again is a change.
      input.value = '';
      if (!ok) throw new Error(data.message || GENERIC);
      leave(input, input.dataset.done || location.pathname);
    });
  });
}
`;

// Passkey buttons (#54): fetch the WebAuthn options, let the browser create or use the passkey
// (@simplewebauthn/browser, served at /assets/webauthn.js and loaded first), then send the result back to Better Auth.
// Served as /assets/passkey.js. It uses the helpers of pages.js.
export const PASSKEY_SCRIPT = `const passkeyCall = async (path, init) => {
  const { ok, data } = await request('/api/auth/passkey/' + path, init);
  if (!ok) throw new Error(data.code === 'SESSION_NOT_FRESH' ? 'Sign in again to add a passkey: it needs a sign-in from the last day.' : data.message || GENERIC);
  return data;
};
const passkeyPost = (path, body) => passkeyCall(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
for (const b of document.querySelectorAll('button[data-passkey]')) {
  b.addEventListener('click', () => run(b, async () => {
    const register = b.dataset.passkey === 'register';
    const optionsJSON = await passkeyCall(register ? 'generate-register-options' : 'generate-authenticate-options');
    const { clientExtensionResults, ...response } = await (register
      ? SimpleWebAuthnBrowser.startRegistration({ optionsJSON })
      : SimpleWebAuthnBrowser.startAuthentication({ optionsJSON })
    ).catch((e) => {
      throw e && e.name === 'NotAllowedError' ? new Error('The passkey request was cancelled or timed out.') : e;
    });
    await passkeyPost(register ? 'verify-registration' : 'verify-authentication', { response });
    leave(b, b.dataset.done);
  }));
}
`;

/** The scripts of a page with passkey buttons; webauthn.js defines SimpleWebAuthnBrowser for passkey.js. */
const PASSKEY_PAGE_SCRIPTS = ['/assets/pages.js', '/assets/forms.js', '/assets/webauthn.js', '/assets/passkey.js'];

/** A button that runs the passkey flow, then goes to `done`. */
const passkeyButton = (flow: 'register' | 'sign-in', done: string, content: string, kind: 'outline' | 'small' = 'outline') =>
  `<button type="button" class="${kind}" data-passkey="${flow}" data-done="${escape(done)}">${content}</button>`;

/** A button that posts `body` to `endpoint`. `content` is trusted HTML (marks and escaped labels). */
const button = (endpoint: string, body: object, content: string, { done, kind = 'outline', confirm }: { done?: string; kind?: 'outline' | 'primary' | 'small' | 'link' | 'danger'; confirm?: string } = {}) =>
  `<button type="button" class="${kind}" data-endpoint="${endpoint}" data-body="${escape(JSON.stringify(body))}"${done ? ` data-done="${escape(done)}"` : ''}${confirm ? ` data-confirm="${escape(confirm)}"` : ''}>${content}</button>`;

export function signInPage({ baseURL, returnTo, appName, error }: { baseURL: string; returnTo: string; appName: string; error?: string }): string {
  // A sign-in comes back here first, so the consent and owner-only checks of /sign-in run before the app is opened.
  // Absolute: Better Auth accepts only some characters in a relative callback address.
  const done = `${baseURL}/sign-in?returnTo=${encodeURIComponent(returnTo)}`;
  const buttons = PROVIDERS.map((p) =>
    button('/api/auth/sign-in/social', { provider: p.id, callbackURL: done, errorCallbackURL: `/sign-in?returnTo=${encodeURIComponent(returnTo)}` }, `${p.mark}<span>Continue with ${escape(p.label)}</span>`),
  ).join('\n');
  return layout(
    'Sign in',
    `<h1>Sign in</h1>
<p class="lead">to continue to <strong>${escape(appName)}</strong></p>
<div class="stack">
${buttons}
${passkeyButton('sign-in', done, `${KEY_MARK}<span>Sign in with a passkey</span>`)}
</div>`,
    `After you sign in, you return to ${escape(appName)}. One sign-in works for every daysofme app.`,
    error,
    PASSKEY_PAGE_SCRIPTS,
  );
}

/** One active session on the account page. `device` is already a short name (devices.ts). */
export type SessionRow = { id: string; current: boolean; device: string; ip: string | null; createdAt: Date; lastUsedAt: Date };

/** Shows a time of the account page. */
type ShowTime = (d: Date) => string;

/** Times in the user's own zone (#160); `zoneNote` names it once above each list, so the rows stay short on a phone. */
function timesIn(zone: string): { time: ShowTime; zoneNote: string } {
  const format = new Intl.DateTimeFormat('en-GB', { timeZone: zone, dateStyle: 'medium', timeStyle: 'short' });
  return { time: (d) => `<time datetime="${d.toISOString()}">${escape(format.format(d))}</time>`, zoneNote: `<p class="hint">Times are in ${escape(zone)}.</p>` };
}

function sessionList(sessions: SessionRow[], self: string, { time, zoneNote }: ReturnType<typeof timesIn>): string {
  const rows = sessions.map(
    (s) => `<li><span class="grow"><span class="title">${escape(s.device)}</span><span class="meta">${s.ip ? `${escape(s.ip)} · ` : ''}signed in ${time(s.createdAt)} · last used ${time(s.lastUsedAt)}</span></span>${
      s.current ? '<span class="badge">This device</span>' : button('/account/sessions/revoke', { id: s.id }, 'Sign out', { done: self, kind: 'small' })
    }</li>`,
  );
  const others = sessions.filter((s) => !s.current).length;
  return `<h2>Active sessions</h2>
${zoneNote}
<ul class="list">
${rows.join('\n')}
</ul>
${others > 1 ? button('/api/auth/revoke-other-sessions', {}, 'Sign out other devices', { done: self }) : ''}`;
}

/** A passkey registered on /account, as the account page lists it. */
export type PasskeyRow = { id: string; name: string | null; createdAt: Date };

function passkeyList(passkeys: PasskeyRow[], canAdd: boolean, self: string, signIn: string, { time, zoneNote }: ReturnType<typeof timesIn>): string {
  const rows = passkeys.map(
    (k) =>
      `<li><span class="grow"><span class="title">${escape(k.name || 'Passkey')}</span><span class="meta">added ${time(k.createdAt)}</span></span>${button('/api/auth/passkey/delete-passkey', { id: k.id }, 'Remove', { done: self, kind: 'small' })}</li>`,
  );
  return `<h2>Passkeys</h2>
<p class="lead">A passkey signs you in if GitHub and Google are both unavailable. Add one on each device you use.</p>${rows.length ? `\n${zoneNote}` : ''}
<ul class="list">
${rows.join('\n') || '<li><span class="grow muted">No passkey yet</span></li>'}
</ul>
${canAdd ? passkeyButton('register', self, 'Add a passkey', 'small') : `<p class="hint">Sign in again to add a passkey: it needs a sign-in from the last day. ${button('/api/auth/sign-out', {}, 'Sign in again', { done: signIn, kind: 'link' })}</p>`}`;
}

/** A linked provider: Better Auth's account row id (what unlink-account takes) and the provider. */
export type LinkedAccount = { id: string; providerId: string };

export type AccountView = {
  linked: LinkedAccount[];
  sessions?: SessionRow[];
  passkeys?: PasskeyRow[];
  /** Better Auth unlinks and registers a passkey only from a session younger than its freshAge; older ones must sign in again. Removing a passkey needs no fresh session. */
  canUnlink?: boolean;
  /** A fixed message for a failed link (rules.ts linkErrorMessage), never the query text. */
  error?: string;
  /** This month's AI usage (#1602): undefined while shared-ai is not configured, null when it did not answer. */
  aiUsage?: AiUsage | null;
  /** The apps that answered the summary call (#1601): undefined while it is not configured. Each links to https://<app>.<root domain>. */
  appUsage?: AppUsage[];
  rootDomain?: string;
  /** The user's donations (#1628): undefined while billing is not configured, null when it did not answer. */
  payments?: PaymentLine[] | null;
  /** Where to donate (shared-billing's /donate); the link is shown only with `payments` */
  donateUrl?: string;
  /** Whether deleting the account also deletes the data in the apps (#151); see `DELETION`. */
  appsDelete?: boolean;
  /** The app the user came from (#158): its address and name, and `here`, this page's absolute address that keeps it. */
  back?: { url: string; appName: string; here: string } | undefined;
  /** The version of the terms that needs consent now; the consent gate compares with it too. */
  currentConsent?: string;
  /** The operator's contact address (legal.ts), for refund requests; null while it is not set. */
  contactEmail?: string | null;
};

const profileForm = (user: { name: string | null; email: string; timeZone?: string | null; locale?: string | null }, self: string) => `<form class="form" data-endpoint="/account/profile" data-done="${escape(self)}#profile">
<label>Display name<input name="name" value="${escape(user.name ?? '')}" maxlength="60" required autocomplete="name" /></label>
<label>Time zone<input name="timeZone" value="${escape(user.timeZone ?? 'Asia/Seoul')}" list="zones" required /></label>
<datalist id="zones">${ZONES.map((z) => `<option value="${z}"></option>`).join('')}</datalist>
<label>Language<input name="locale" value="${escape(user.locale ?? 'ko')}" maxlength="35" required /></label>
<button type="submit" class="small">Save profile</button>
</form>
<p class="hint">Apps use these for names, dates and times.</p>
<label class="file">Profile image (PNG or JPEG, up to 1 MB)<input type="file" accept="image/png,image/jpeg" data-upload="/account/avatar" data-done="${escape(self)}#profile" /></label>
${button('/account/profile', { removeImage: true }, 'Remove image', { done: `${self}#profile`, kind: 'small' })}
<p class="hint">Without an upload, your image comes from GitHub or Google.</p>`;

// The runtime's list has no UTC, which is a common choice.
const ZONES = ['UTC', ...Intl.supportedValuesOf('timeZone').filter((zone) => zone !== 'UTC')];

/** The signed-in user as the account center shows it. */
export type AccountUser = { name: string | null; email: string; timeZone?: string | null; locale?: string | null; role?: string | null; plan?: string | null; consentVersion?: string | null; sensitiveConsent?: string | null };

/** The "My apps" section: each app that answered, with how much it keeps and when it last changed (#1601). Numbers only, never content. */
function appsSection(apps: AppUsage[] | undefined, rootDomain = 'daysofme.com'): string {
  const head = '<h2>My apps</h2>';
  if (apps === undefined) return `${head}\n${empty('The apps you use and the data each one keeps will be listed here, with export and deletion.')}`;
  if (!apps.length) return `${head}\n${empty('No app has reported data for you yet.')}`;
  const rows = apps
    .map((a) => {
      const last = a.lastActivityAt ? `last change <time datetime="${escape(a.lastActivityAt)}">${escape(a.lastActivityAt.slice(0, 10))}</time>` : 'no recent change';
      return `<li><span class="grow"><span class="title">${escape(appName(a.app))}</span><span class="meta">${a.total.toLocaleString('en-US')} ${a.total === 1 ? 'record' : 'records'} · ${last}</span></span><a class="small" href="https://${escape(a.app)}.${escape(rootDomain)}">Open</a></li>`;
    })
    .join('\n');
  return `${head}\n<ul class="list">\n${rows}\n</ul>\n${empty('Only counts and dates are shown here, never what is inside. An app that does not answer is left out.')}`;
}

const won = (n: number) => `${n.toLocaleString('en-US')} KRW`;
const STATUS_TEXT: Record<string, string> = { paid: 'Paid', pending: 'Not completed', failed: 'Failed', review: 'Being checked' };

/**
 * The plan and payments section: the plan, then each donation with its status, any refund and the PortOne receipt (#1628).
 * The terms have no refund rules yet, so it names whom to ask instead of pointing to them (#167).
 */
function planSection(plan: string | null | undefined, payments: PaymentLine[] | null | undefined, donateUrl: string | undefined, contactEmail: string | null | undefined): string {
  const head = `<h2>Plan and payments</h2>\n<ul class="list"><li><span class="grow"><span class="title">Current plan</span></span><span class="badge">${escape(plan ?? 'free')}</span></li></ul>`;
  if (payments === undefined) return `${head}\n${empty('Payments will appear here when paid plans exist.')}`;
  const donate = donateUrl && /^https?:\/\//.test(donateUrl) ? `<p class="hint"><a href="${escape(donateUrl)}">Make a donation</a></p>` : '';
  if (payments === null) return `${head}\n${empty('Your payments cannot be shown right now. Try again later.')}\n${donate}`;
  const shown = payments.filter((p) => p.status === 'paid' || p.refunded > 0);
  if (!shown.length) return `${head}\n${empty('You have not made a payment yet.')}\n${donate}`;
  const rows = shown
    .map((p) => {
      const refund = p.refunded ? ` · refunded ${won(p.refunded)}` : '';
      const receipt = p.receiptUrl ? `<a class="small" href="${escape(p.receiptUrl)}" rel="noopener noreferrer">Receipt</a>` : '';
      return `<li><span class="grow"><span class="title">Donation ${won(p.amount)}</span><span class="meta"><time datetime="${escape(p.createdAt)}">${escape(p.createdAt.slice(0, 10))}</time> · ${escape(STATUS_TEXT[p.status] ?? p.status)}${refund}</span></span>${receipt}</li>`;
    })
    .join('\n');
  const refunds = contactEmail ? ` To ask for a refund, write to <a href="mailto:${escape(contactEmail)}">${escape(contactEmail)}</a>.` : '';
  return `${head}\n<ul class="list">\n${rows}\n</ul>\n${donate}${empty(`Cards are handled by PortOne; this site never sees your card number.${refunds}`)}`;
}

const tokens = (n: number) => n.toLocaleString('en-US');

/** The AI usage section: this month's tokens against the limit, a meter, or why there is nothing to show (#1602). */
function aiSection(usage: AiUsage | null | undefined): string {
  const head = '<h2>AI usage</h2>';
  if (usage === undefined) return `${head}\n${empty('AI usage is not available yet.')}`;
  if (usage === null) return `${head}\n${empty('The AI service does not answer right now. Try again later.')}`;
  const limit = usage.tokenLimit;
  const meter = limit ? `<progress max="${limit}" value="${Math.min(usage.tokensUsed, limit)}" aria-label="AI tokens used this month"></progress>` : '';
  const over = limit && usage.tokensUsed >= limit ? '<p class="hint">You have reached this month\'s allowance. It starts again next month.</p>' : '';
  return `${head}\n<ul class="list"><li><span class="grow"><span class="title">Tokens used in ${escape(usage.month)}</span><span class="meta">${limit ? `of ${tokens(limit)} this month` : 'no monthly limit'}</span></span><span class="badge">${tokens(usage.tokensUsed)}</span></li></ul>\n${meter}${over}`;
}

/**
 * What the account page, the terms and the privacy policy say about deleting an account (#151). `everywhere` is true only
 * while apps are configured to receive user.deleted (APP_EVENT_URLS); without them the pages must not promise it.
 * Raise CONSENT_VERSION (consent.ts) when the shown text changes, also when it changes because receivers were configured.
 */
const DELETION = {
  everywhere: {
    account: 'This removes your account and tells every app to delete your data. It cannot be undone.',
    confirm: 'Delete your account and all your data in every app? This cannot be undone.',
    terms: 'You can leave at any time by deleting your account; deleting removes your data in every app.',
    kept: 'Your account and app data: until you delete your account, or the purpose ends.',
    deleted: 'When you delete your account, your data is removed from every app.',
    right: 'delete your account from your account page; every app removes your data.',
  },
  accountOnly: {
    account: 'This deletes your sign-in account. The data you entered in the apps is not deleted with it: to have that deleted too, write to the contact in the <a href="/privacy">privacy policy</a> before you delete your account. It cannot be undone.',
    confirm: 'Delete your sign-in account? The data you entered in the apps is not deleted with it. This cannot be undone.',
    terms: 'You can leave at any time by deleting your account. That deletes your sign-in account; to have the data you entered in the apps deleted too, write to the contact below before you delete your account.',
    kept: 'Your sign-in account: until you delete it, or the purpose ends. The data you enter in the apps: until you ask for it to be deleted, or the purpose ends.',
    deleted: 'When you delete your account, your sign-in account is deleted. The data you entered in the apps is deleted when you ask the contact above.',
    right: 'delete your sign-in account from your account page. To have the data you entered in the apps deleted too, write to the contact above before you delete your account.',
  },
} as const;
const deletionText = (appsDelete: boolean) => DELETION[appsDelete ? 'everywhere' : 'accountOnly'];

/** The sections of the account center, in order: id and label. Each is a block of the one /account page, reached by its anchor. */
export const ACCOUNT_SECTIONS = [
  ['profile', 'Profile'],
  ['sign-in', 'Sign-in'],
  ['sessions', 'Devices'],
  ['consents', 'Consents'],
  ['data', 'My data'],
  ['apps', 'My apps'],
  ['ai', 'AI usage'],
  ['plan', 'Plan'],
] as const;

/** One block of the account page. `error` adds the line where the section's own actions report a problem (#159). */
const section = (id: string, body: string, error?: string) => `<section class="part" id="${id}">\n${body}\n${error === undefined ? '' : `<p class="error" role="alert">${escape(error)}</p>\n`}</section>`;
const empty = (text: string) => `<p class="hint">${text}</p>`;

export function accountPage(user: AccountUser, { linked, sessions = [], passkeys = [], canUnlink = true, error, aiUsage, appUsage, rootDomain, payments, donateUrl, back, currentConsent = CONSENT_VERSION, contactEmail, appsDelete = false }: AccountView): string {
  const deletion = deletionText(appsDelete);
  // Every action comes back to this page, and a new sign-in does too, with the app's address kept.
  const self = back?.here ?? '/account';
  const signIn = back ? `/sign-in?returnTo=${encodeURIComponent(back.here)}` : '/sign-in';
  const consentLink = back ? `/consent?returnTo=${encodeURIComponent(back.here)}` : '/consent';
  const times = timesIn(user.timeZone && isTimeZone(user.timeZone) ? user.timeZone : DEFAULT_TIME_ZONE);
  // The last provider can never be unlinked: it is the only way to sign in.
  const unlinkable = linked.length > 1;
  const rows = PROVIDERS.map((p) => {
    const account = linked.find((a) => a.providerId === p.id);
    const action = !account
      ? !canUnlink
        ? ''
        : button('/api/auth/link-social', { provider: p.id, callbackURL: self, errorCallbackURL: self }, `Link ${escape(p.label)}`, { kind: 'small' })
      : `<span class="badge">Linked</span>${unlinkable && canUnlink ? button('/api/auth/unlink-account', { accountId: account.id }, `Unlink ${escape(p.label)}`, { done: self, kind: 'small' }) : ''}`;
    return `<li>${p.mark}<span class="grow">${escape(p.label)}</span>${action}</li>`;
  }).join('\n');
  const signInAgain = (label: string) => button('/api/auth/sign-out', {}, label, { done: signIn, kind: 'link' });
  const linkable = PROVIDERS.some((p) => !linked.some((a) => a.providerId === p.id));
  const linkNote = linkable && !canUnlink ? `<p class="hint">Linking needs a sign-in from the last day. ${signInAgain('Sign in again to link')}</p>` : '';
  const unlinkNote = unlinkable && !canUnlink ? `<p class="hint">To unlink a provider, sign in again first: unlinking needs a sign-in from the last day. ${signInAgain('Sign in again')}</p>` : '';
  const isOwner = user.role === 'owner';
  const nav = ACCOUNT_SECTIONS.map(([id, label]) => `<a href="#${id}">${label}</a>`).join('\n');
  // As in the gate (consent.ts): only the current version counts, and the owner needs none.
  const outdated = !isOwner && user.consentVersion !== currentConsent;
  const sensitiveText = !user.sensitiveConsent ? 'not allowed' : isOwner || user.sensitiveConsent === currentConsent ? 'allowed' : `allowed for version ${escape(user.sensitiveConsent)} only, so not in use now`;
  const consents = user.consentVersion
    ? `${outdated ? `<p>The terms or the privacy policy have changed: version ${escape(currentConsent)} needs your consent before the apps work again. <a href="${escape(consentLink)}">Read and accept the new version</a></p>\n` : ''}<ul class="list"><li><span class="grow"><span class="title">Terms and privacy policy</span><span class="meta">accepted version ${escape(user.consentVersion)}</span></span></li><li><span class="grow"><span class="title">Sensitive data (health and body)</span><span class="meta">${sensitiveText}</span></span></li></ul>\n<p class="hint"><a href="${escape(consentLink)}">Review or change your consent</a> · <a href="/terms">Terms</a> · <a href="/privacy">Privacy policy</a></p>`
    : isOwner
      ? empty('The owner account needs no consent record. <a href="/terms">Terms</a> · <a href="/privacy">Privacy policy</a>')
      : empty(`You have not accepted the terms yet. <a href="${escape(consentLink)}">Review and accept</a>`);
  const remove = isOwner
    ? ''
    : section('delete', `<h2>Delete my account</h2>\n<p class="hint">${deletion.account}</p>\n${canUnlink ? button('/api/auth/delete-user', {}, 'Delete my account', { done: '/sign-in', kind: 'danger', confirm: deletion.confirm }) : `<p class="hint">Deleting needs a sign-in from the last day. ${signInAgain('Sign in again to delete your account')}</p>`}`, '');
  return layout(
    'Account',
    `${back ? `<p class="back"><a href="${escape(back.url)}">Back to ${escape(back.appName)}</a></p>\n` : ''}<h1>${escape(user.name ?? user.email)}</h1>
<p class="lead">${escape(user.email)}</p>
<nav class="tabs" aria-label="Account sections">
${nav}
</nav>
${section('profile', `<h2>Profile</h2>
<ul class="list"><li><span class="grow"><span class="title">${escape(user.name ?? user.email)}</span><span class="meta">${escape(user.email)}</span></span><span class="badge">${isOwner ? 'Owner' : 'User'}</span></li></ul>
${profileForm(user, self)}`, '')}
${section('sign-in', `<h2>Sign-in methods</h2>
<ul class="list">
${rows}
</ul>
${linkNote}
${unlinkNote}
${passkeyList(passkeys, canUnlink, self, signIn, times)}`, error ?? '')}
${section('sessions', sessions.length ? sessionList(sessions, self, times) : '<h2>Active sessions</h2>' + empty('No other sessions.'), '')}
${section('consents', `<h2>Consents</h2>\n${consents}`)}
${section('data', `<h2>My data</h2>\n<p class="hint"><a href="/account/export">Download my account data</a> (JSON). Each app will add its own export. Deleting your account is at the bottom of this page.</p>`)}
${section('apps', appsSection(appUsage, rootDomain))}
${section('ai', aiSection(aiUsage))}
${section('plan', planSection(user.plan, payments, donateUrl, contactEmail))}
${remove}
${button('/api/auth/sign-out', {}, 'Sign out', { done: signIn })}`,
    'This account signs you in to every daysofme app.',
    '',
    PASSKEY_PAGE_SCRIPTS,
    true,
  );
}

/** The consent page (#103). The texts it links to are termsPage and privacyPage below. */
export function consentPage({ returnTo, appName, version, accepted, sensitive, earlierSensitive = false }: { returnTo: string; appName: string; version: string; accepted: boolean; sensitive: boolean; earlierSensitive?: boolean }): string {
  // The buttons that accept carry the version shown here, so the server can refuse a page that is out of date (#154).
  const here = `/consent?returnTo=${encodeURIComponent(returnTo)}`;
  const withdraw = button('/account/consent', { withdraw: true }, 'Withdraw the sensitive-data consent', { done: here });
  const buttons = accepted
    ? `<p class="hint">You accepted version ${escape(version)}. Sensitive data: <strong>${sensitive ? 'allowed' : 'not allowed'}</strong>.</p>
${sensitive ? withdraw : button('/account/consent', { version, sensitive: true }, 'Allow sensitive data', { done: here })}
<p class="hint"><a href="${escape(returnTo)}">Continue to ${escape(appName)}</a></p>`
    : `${button('/account/consent', { version, sensitive: false }, 'Agree and continue', { done: returnTo, kind: 'primary' })}
${button('/account/consent', { version, sensitive: true }, 'Agree, and allow sensitive data', { done: returnTo })}${earlierSensitive ? `\n${withdraw}` : ''}`;
  return layout(
    'Consent',
    `<h1>Before you continue</h1>
<p class="lead">to use <strong>${escape(appName)}</strong>, read and accept the <a href="/terms">terms of service</a> and the <a href="/privacy">privacy policy</a> (version ${escape(version)}).</p>
<p class="hint">Sensitive data means health and body data, such as workouts, diet and sleep. Apps that keep it work only if you also allow it. You can withdraw it here at any time.</p>
<div class="stack">
${buttons}
</div>`,
    'Your consent is recorded with the time and your IP address.',
  );
}

/** Shown instead of returning a signed-in non-owner to an owner-only app (#101). */
export function privateAppPage({ appName }: { appName: string }): string {
  return layout(
    'Private app',
    `<h1>This app is private</h1>
<p class="lead"><strong>${escape(appName)}</strong> is not open to other accounts yet.</p>
<p class="hint">You are signed in, and your other daysofme apps still work.</p>
<p class="hint"><a href="/account">Go to my account</a></p>`,
    'Only the owner can use this app.',
  );
}

export function signOutPage({ returnTo, appName }: { returnTo: string; appName: string }): string {
  return layout(
    'Sign out',
    `<h1>Sign out</h1>
<p class="lead">This signs you out of every daysofme app.</p>
${button('/api/auth/sign-out', {}, 'Sign out', { done: `/sign-in?returnTo=${encodeURIComponent(returnTo)}`, kind: 'primary' })}`,
    `You can sign in again to return to ${escape(appName)}.`,
  );
}

const value = (v: string | null) => (v ? escape(v) : '<strong>[not set]</strong>');

/** A notice at the top of the legal pages while the operator details are missing. */
const draftNotice = (legal: LegalInfo) => (missingLegal(legal).length ? `<p class="hint"><strong>Draft.</strong> The operator details are not set yet (${missingLegal(legal).join(', ')}). This text is not final.</p>` : '');

const FOOT = '<a href="/terms">Terms of service</a> · <a href="/privacy">Privacy policy</a> · <a href="/about">About</a>';

/** What daysofme is (#77, #116): the application home page the Google consent screen asks for. Public, no scripts. */
export function aboutPage(): string {
  return layout(
    'About',
    `<h1>About daysofme</h1>
<p class="lead">Small apps for everyday records</p>
<div class="doc">
<p>daysofme is a set of small apps for keeping your own records: a study log, a workout memo, a money ledger, a diary, a routine planner and more. Each app keeps your data for you and nobody else.</p>
<h2>Sign-in</h2>
<p>All the apps share one sign-in at auth.daysofme.com. You sign up with a Google or GitHub account (or add a passkey later) and accept the <a href="/terms">terms of service</a> and the <a href="/privacy">privacy policy</a>. Signing in once signs you in to every app you may use. Some apps are not open to other accounts yet and show a "private" page instead.</p>
<h2>Google features</h2>
<p>Google is used for sign-in. The study log app can also copy its study schedule and review dates to a separate calendar named "Study log", which it creates in your Google account. See the <a href="/privacy">privacy policy</a> for exactly what is used.</p>
</div>`,
    FOOT,
    '',
    [],
    true,
  );
}

/** The terms of service (#116): a draft for the operator to review. Public, no scripts. */
export function termsPage(legal: LegalInfo, version: string, appsDelete = false): string {
  return layout(
    'Terms of service',
    `<h1>Terms of service</h1>
<p class="lead">Version ${escape(version)}</p>
${draftNotice(legal)}
<div class="doc">
<p>These terms are between you and ${value(legal.operator)} (the operator) and cover daysofme and its apps.</p>
<h2>Your account</h2>
<ul>
<li>You sign up with a Google or GitHub account, and keep it and any passkey under your control. You are responsible for what happens under your account.</li>
<li>One person, one account. Give true information, and tell the operator at once if you think someone else has your account.</li>
</ul>
<h2>What you may do</h2>
<ul>
<li>Use the apps for your own records. Do not try to break, overload or scan the service, reach another person's data, or use it to break the law or harm others.</li>
<li>The service limits how many requests an account can make and how many accounts can be created, to keep it available for everyone.</li>
</ul>
<h2>Your data</h2>
<p>Your data stays yours. The operator uses it only to run the apps for you, as the <a href="/privacy">privacy policy</a> says. You can download your account data and delete your account at any time from your account page.</p>
<h2>AI features</h2>
<p>Some apps can use an AI service. Answers can be wrong; check them before you rely on them. What you send to an AI feature goes to the AI provider as the privacy policy says.</p>
<h2>Availability and changes</h2>
<p>The apps are offered as they are, with no promise that they are always available or free of errors, and the operator is not liable for loss that the law allows to be excluded. Features and these terms can change; a new version of the terms asks for your consent again.</p>
<h2>Suspension and ending</h2>
<p>The operator can suspend an account that breaks these terms or puts the service at risk. ${deletionText(appsDelete).terms}</p>
<h2>Payments</h2>
<p>Prices, billing, cancellation and refunds will be written here before any paid plan or payment is offered.</p>
<h2>Contact and law</h2>
<p>Contact: ${value(legal.contactEmail)}. These terms follow the law of the Republic of Korea.</p>
</div>`,
    FOOT,
    '',
    [],
    true,
  );
}

/** The privacy policy (#116): what is collected, why, how long, who processes it, transfers abroad. Public, no scripts. */
export function privacyPage(legal: LegalInfo, version: string, appsDelete = false): string {
  const deletion = deletionText(appsDelete);
  return layout(
    'Privacy policy',
    `<h1>Privacy policy</h1>
<p class="lead">Version ${escape(version)}</p>
${draftNotice(legal)}
<div class="doc">
<p>This policy says what personal information daysofme collects, why, how long it is kept, who handles it and what rights you have, under the Personal Information Protection Act of Korea.</p>
<h2>Who is responsible</h2>
<p>Operator: ${value(legal.operator)}. Privacy officer: ${value(legal.officerName)}. Contact: ${value(legal.contactEmail)}.</p>
<h2>What is collected and why</h2>
<ul>
<li><strong>Sign-in data</strong> (needed to sign you in): name, email address and profile image from Google or GitHub, the provider's account id, and the profile you set (name, time zone, language, and a profile image if you upload one; the file is stored here and served at a public address so your apps can show it, and it is deleted when you remove it or delete your account).</li>
<li><strong>Security records</strong> (needed to protect your account and the service): IP address, device (browser and system), sign-in times, active sessions, and security events such as a new device or a suspension.</li>
<li><strong>Consent records</strong> (needed by law): which terms and policy version you accepted, when, and from which IP address.</li>
<li><strong>The data you enter in each app</strong> (needed to provide the app): for example study records, workouts, diet, sleep, health notes, diary entries, certificates, routines, money and asset records. Only you can see yours.</li>
<li><strong>AI requests</strong> (only when you use an AI feature): the text you send and the data the feature reads for you.</li>
</ul>
<h2>Sensitive information</h2>
<p>Health and body data (workouts, diet, sleep, health notes) is sensitive information. Apps that keep it work only if you give a separate consent on the consent page, and you can withdraw it there at any time; the app then stops answering.</p>
<h2>How long it is kept</h2>
<ul>
<li>${deletion.kept}</li>
<li>Sessions: up to 30 days after sign-in. Security records: 12 months. Consent records: as long as the account exists.</li>
<li>${deletion.deleted} Backups made before then expire on their normal schedule and are not used for anything else.</li>
</ul>
<h2>Who handles it, and transfers abroad</h2>
<ul>
<li><strong>Hosting</strong>: Amazon Web Services (the server and backups). The data is stored in the Seoul region.</li>
<li><strong>Sign-in providers</strong>: Google and GitHub (United States and elsewhere) tell the service who you are when you sign in; they receive the fact of the sign-in.</li>
<li><strong>AI</strong>: when you use an AI feature, the text and data it needs are sent to Anthropic (the Claude API, United States). They are used to answer you. This transfer happens only for the AI feature you use; if you do not want it, do not use AI features.</li>
<li>Nothing is sold, shared for advertising, or used to train AI models.</li>
</ul>
<h2>Your rights</h2>
<ul>
<li><strong>Read and correct</strong>: your account page shows your information and lets you edit your profile.</li>
<li><strong>Download</strong>: <a href="/account/export">download your account data</a> (JSON). Each app will add its own export.</li>
<li><strong>Delete</strong>: ${deletion.right}</li>
<li><strong>Withdraw consent</strong>: on the <a href="/consent">consent page</a>. Withdrawing the terms means leaving the service.</li>
<li>You can also ask the privacy officer above, and complain to the Personal Information Protection Commission.</li>
</ul>
<h2>Safeguards</h2>
<p>Connections use HTTPS, sign-in uses secure cookies and only verified providers, access to the servers is limited to the operator, and security events are recorded and checked. If personal information is leaked, the people affected are told without delay (within 72 hours), and the regulator is told where the law requires it.</p>
<h2>Cookies</h2>
<p>One cookie keeps you signed in on every daysofme app. There are no advertising or tracking cookies.</p>
<h2>Google data (study log)</h2>
<p>If you choose "Connect Google Calendar" in the study log's Settings, the app asks for one permission: the Google Calendar scope <code>calendar.app.created</code>. It lets the app create its own calendar, named "Study log", and add, change and delete events on that calendar. It cannot see or change your other calendars or their events.</p>
<ul>
<li>What is sent to Google: event titles and dates for planned study days and review due dates, such as the schedule title, the review round, and the textbook or chapter name. Notes, memos and exercise text are never sent.</li>
<li>What is read from Google: only the answers to the app's own requests, such as the calendar's ID. Changes you make in Google Calendar are not read back.</li>
<li>What is stored: the long-term access token (refresh token) Google gives the app, encrypted in the study log's database and never written to logs.</li>
<li>Sharing: your Google data is not shared with anyone, sold, or used for advertising or for training AI models. The app uses it only for the features above.</li>
<li>To revoke access: choose "Disconnect" under Google Calendar in the study log's Settings, or remove daysofme under "Third-party apps and services" in your Google account (myaccount.google.com/permissions). The "Study log" calendar stays in your Google account, and you can delete it there.</li>
</ul>
<h2>Changes</h2>
<p>If this policy changes, its version changes before the change takes effect, and you are asked to accept it again.</p>
</div>`,
    FOOT,
    '',
    [],
    true,
  );
}
