// Runs the page scripts with a stubbed document, location and fetch (#159). All three run in one context, as on the page.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import vm from 'node:vm';
import { accountPage, FORM_SCRIPT, PASSKEY_SCRIPT, SCRIPT } from '../src/pages.js';

type Line = { textContent: string; scrolled: number; scrollIntoView: () => void };
type Handler = (e: { preventDefault: () => void }) => Promise<void> | undefined;
const line = (textContent = ''): Line => ({ textContent, scrolled: 0, scrollIntoView() { this.scrolled += 1; } });

/** A control in a section with its own error line, or outside every section. */
const control = (dataset: Record<string, string>, own: Line | null, extra: object = {}) => {
  const handlers: Handler[] = [];
  return { dataset, disabled: false, handlers, closest: () => (own ? { querySelector: () => own } : null), addEventListener: (_: string, h: Handler) => void handlers.push(h), ...extra };
};
type Control = ReturnType<typeof control>;
const fire = (c: Control) => c.handlers[0]!({ preventDefault: () => {} });

const DONE = '/account#profile';
function page({ fetch, href = 'https://auth.daysofme.com/account', serverError = '', webauthn = {} }: { fetch: (url: string, init: object) => Promise<unknown>; href?: string; serverError?: string; webauthn?: object }) {
  const [profile, signIn, bottom] = [line('old problem'), line(serverError), line()];
  const submit = control({}, profile);
  const form = control({ endpoint: '/account/profile', done: DONE }, profile, { querySelector: () => submit });
  const upload = control({ upload: '/account/avatar', done: DONE }, profile, { files: [{ type: 'image/png' }], value: 'x.png' });
  const unlink = control({ endpoint: '/api/auth/unlink-account', body: '{"accountId":"1"}', done: '/account' }, signIn);
  const signOut = control({ endpoint: '/api/auth/sign-out', body: '{}', done: '/sign-in' }, null);
  const passkey = control({ passkey: 'register', done: '/account' }, signIn);
  const found: Record<string, unknown[]> = { 'button[data-endpoint]': [unlink, signOut], 'form[data-endpoint]': [form], 'input[type=file][data-upload]': [upload], 'button[data-passkey]': [passkey], '.error': [profile, signIn, bottom] };
  const visits: string[] = [];
  // As in a browser, a new #part changes the address at once and any other address only after the page has gone.
  const location = {
    href,
    pathname: new URL(href).pathname,
    assign(url: string) {
      visits.push(url);
      const target = new URL(url, this.href);
      if (target.hash && target.href.split('#')[0] === this.href.split('#')[0]) this.href = target.href;
    },
    reload: () => void visits.push('reload'),
  };
  const document = {
    querySelectorAll: (q: string) => found[q] ?? assert.fail(q),
    querySelector: (q: string) => (q === '#error' ? bottom : q === '.part .error:not(:empty)' ? ([signIn].find((l) => l.textContent) ?? null) : assert.fail(q)),
  };
  const context = vm.createContext({ document, location, fetch, URL, FormData: class { *[Symbol.iterator]() { yield ['name', 'New']; } }, SimpleWebAuthnBrowser: webauthn });
  for (const script of [SCRIPT, FORM_SCRIPT, PASSKEY_SCRIPT]) vm.runInContext(script, context);
  return { profile, signIn, bottom, submit, form, upload, unlink, signOut, passkey, visits };
}
const answer = (ok: boolean, data: unknown) => async () => ({ ok, json: async () => data });
const offline = async () => Promise.reject(new TypeError('Failed to fetch'));

test('a saved profile reloads the account page, because its address changes only by the #part', async () => {
  const p = page({ fetch: answer(true, { status: true }) });
  await fire(p.form);
  assert.deepEqual(p.visits, [DONE, 'reload']);
  assert.equal(p.submit.disabled, false);
  assert.equal(p.profile.textContent, '', 'the earlier problem is cleared');
  // Already at #profile, from the save before.
  const again = page({ fetch: answer(true, {}), href: `https://auth.daysofme.com${DONE}` });
  await fire(again.upload);
  assert.deepEqual(again.visits, [DONE, 'reload']);
});

test('an address that loads a page by itself is not reloaded', async () => {
  const p = page({ fetch: answer(true, {}) });
  await fire(p.unlink);
  await fire(p.signOut);
  assert.deepEqual(p.visits, ['/account', '/sign-in']);
  assert.equal(p.unlink.disabled, true, 'off until the page has gone');
  // From /account?error=... the query changes too.
  const failed = page({ fetch: answer(true, {}), href: 'https://auth.daysofme.com/account?error=x' });
  await fire(failed.form);
  assert.deepEqual(failed.visits, [DONE]);
});

test('a button follows the provider address the endpoint returns', async () => {
  const p = page({ fetch: answer(true, { url: 'https://github.com/login/oauth/authorize?x=1' }) });
  await fire(p.unlink);
  assert.deepEqual(p.visits, ['https://github.com/login/oauth/authorize?x=1']);
});

test('a dropped connection turns every control on again and says so in its section', async () => {
  const p = page({ fetch: offline });
  for (const [c, handle, where] of [[p.submit, p.form, p.profile], [p.upload, p.upload, p.profile], [p.unlink, p.unlink, p.signIn], [p.passkey, p.passkey, p.signIn], [p.signOut, p.signOut, p.bottom]] as const) {
    where.textContent = '';
    await fire(handle);
    assert.equal(c.disabled, false);
    assert.match(where.textContent, /could not be reached/);
    assert.ok(where.scrolled > 0);
    assert.deepEqual([p.profile, p.signIn, p.bottom].filter((l) => l !== where).map((l) => l.textContent), ['', ''], 'only the nearest line');
  }
  assert.deepEqual(p.visits, []);
});

test('a refused upload shows its reason in the Profile section, and the same file can be chosen again', async () => {
  const p = page({ fetch: answer(false, { message: 'The image is larger than 1 MB.' }) });
  await fire(p.upload);
  assert.equal(p.profile.textContent, 'The image is larger than 1 MB.');
  assert.equal((p.upload as unknown as { value: string }).value, '');
  assert.equal(p.upload.disabled, false);
});

test('an old session, an answer that is not JSON, and a cancelled passkey show their own message', async () => {
  const old = page({ fetch: answer(false, { code: 'SESSION_NOT_FRESH' }) });
  await fire(old.unlink);
  assert.match(old.signIn.textContent, /^Sign in again: this needs/);
  const html = page({ fetch: async () => ({ ok: false, json: offline }) });
  await fire(html.form);
  assert.equal(html.profile.textContent, 'Something went wrong. Try again.');
  const cancelled = page({ fetch: answer(true, {}), webauthn: { startRegistration: async () => Promise.reject(Object.assign(new Error('x'), { name: 'NotAllowedError' })) } });
  await fire(cancelled.passkey);
  assert.match(cancelled.signIn.textContent, /cancelled or timed out/);
  assert.equal(cancelled.passkey.disabled, false);
});

test('a link error is shown in the Sign-in section and scrolled to', () => {
  const html = accountPage({ name: 'A', email: 'a@example.com', role: 'user' }, { linked: [{ id: '1', providerId: 'github' }], error: 'Linking <failed>.' });
  const part = (id: string) => html.slice(html.indexOf(`id="${id}"`)).split('</section>')[0]!;
  assert.match(part('sign-in'), /<p class="error" role="alert">Linking &#60;failed&#62;\.<\/p>/);
  for (const id of ['profile', 'sessions', 'delete']) assert.match(part(id), /<p class="error" role="alert"><\/p>/, id);
  assert.match(html, /<p id="error" class="error" role="alert"><\/p>/);
  assert.equal(page({ fetch: offline, serverError: 'Linking failed.' }).signIn.scrolled, 1);
});
