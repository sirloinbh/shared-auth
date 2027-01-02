import assert from 'node:assert/strict';
import test from 'node:test';
import { returnName } from '../src/apps.js';
import { ACCOUNT_SECTIONS, accountPage, signInPage, signOutPage } from '../src/pages.js';
import { STYLES, TOKENS_VERSION } from '../src/styles.js';

const own = 'https://auth.daysofme.com';
const app = 'https://workout-memo.daysofme.com/logs';

const pages = {
  'sign-in': signInPage({ baseURL: 'https://auth.daysofme.com', returnTo: app, appName: 'FORM · My Workout Log' }),
  account: accountPage({ name: 'Owner', email: 'owner@example.com' }, { linked: [{ id: 'a1', providerId: 'github' }] }),
  'sign-out': signOutPage({ returnTo: app, appName: 'FORM · My Workout Log' }),
};

test('the stylesheet uses the shared design token values in light and dark mode', () => {
  assert.match(STYLES, /--background: oklch\(1 0 0\)/);
  assert.match(STYLES, /--primary: oklch\(0\.205 0 0\)/);
  assert.match(STYLES, /--radius: 0\.625rem/);
  assert.match(STYLES, /"Pretendard Variable", Pretendard/);
  assert.match(STYLES, /@media \(prefers-color-scheme: dark\)[\s\S]*--background: oklch\(0\.145 0 0\)/);
  // Brand colors live only in the Google mark; the stylesheet uses token values alone.
  assert.doesNotMatch(STYLES, /#[0-9a-f]{3,8}\b/i);
});

test('every page loads the shared stylesheet and script and has no inline code', () => {
  for (const [name, page] of Object.entries(pages)) {
    assert.match(page, /<link rel="stylesheet" href="\/assets\/pages\.css" \/>/, name);
    assert.match(page, /<script src="\/assets\/pages\.js"><\/script>/, name);
    assert.match(page, /<section class="card">/, name);
    // The Content-Security-Policy (#38) blocks inline code: no <style>, no script body, no style or on* attributes.
    assert.doesNotMatch(page, /<style|<script>|<script [^>]*>[^<]|\sstyle=|\son[a-z]+=/i, name);
  }
});

test('the token copy names a released design-tokens version', () => {
  assert.match(TOKENS_VERSION, /^\d+\.\d+\.\d+$/);
});

test('the sign-in page names the app and offers both providers with their marks', () => {
  const page = pages['sign-in'];
  assert.match(page, /to continue to <strong>FORM · My Workout Log<\/strong>/);
  assert.match(page, /<svg class="mark" viewBox="0 0 16 16"[^>]*><path fill="currentColor"[^>]*><\/svg><span>Continue with GitHub<\/span>/);
  assert.match(page, /<svg class="mark" viewBox="0 0 48 48"[\s\S]*#4285F4[\s\S]*<\/svg><span>Continue with Google<\/span>/);
  assert.match(page, /you return to FORM · My Workout Log/);
});

test('the passkey sign-in button carries the key mark in the text color and keeps its name', () => {
  const page = pages['sign-in'];
  assert.match(page, /data-passkey="sign-in"[^>]*><svg class="mark" viewBox="0 0 24 24" aria-hidden="true"[^>]*stroke="currentColor"[^>]*>[\s\S]*?<\/svg><span>Sign in with a passkey<\/span><\/button>/);
});

test('the sign-in page escapes the app name and shows the error inside the card', () => {
  const page = signInPage({ baseURL: 'https://auth.daysofme.com', returnTo: own, appName: '<b>x</b>', error: 'Refused <now>' });
  assert.doesNotMatch(page, /<b>x<\/b>/);
  assert.match(page, /<p id="error" class="error" role="alert">Refused &#60;now&#62;<\/p>/);
});

test('the account page lists the sign-in methods and offers to link the missing one', () => {
  const page = pages.account;
  assert.match(page, /GitHub<\/span><span class="badge">Linked<\/span>/);
  assert.match(page, /data-endpoint="\/api\/auth\/link-social"[^>]*>Link Google<\/button>/);
});

test('the return name is the app display name, the host for an unknown app, or the account', () => {
  assert.equal(returnName(app, own), 'FORM · My Workout Log');
  assert.equal(returnName('https://study-log.daysofme.com/', own), 'Study Log');
  assert.equal(returnName('https://new-app.daysofme.com/', own), 'new-app.daysofme.com');
  assert.equal(returnName(`${own}/account`, own), 'your account');
  assert.equal(returnName('not a url', own), 'your account');
});

test('the account center has every section reachable from the navigation, with empty states for what comes later', () => {
  const page = accountPage({ name: 'Guest', email: 'g@example.net', role: 'user', plan: 'free', consentVersion: '2026-12-15', sensitiveConsent: null }, { linked: [{ id: 'a1', providerId: 'github' }] });
  assert.match(page, /<nav class="tabs" aria-label="Account sections">/);
  for (const [id, label] of ACCOUNT_SECTIONS) {
    assert.match(page, new RegExp(`<a href="#${id}">${label}</a>`), id);
    assert.match(page, new RegExp(`<section class="part" id="${id}">`), id);
  }
  assert.match(page, /accepted version 2026-12-15/);
  assert.match(page, /Sensitive data \(health and body\)<\/span><span class="meta">not allowed/);
  assert.match(page, /will be listed here/);
  assert.match(page, /Current plan[\s\S]*?<span class="badge">free<\/span>/);
  assert.doesNotMatch(page, /<style|<script>|\sstyle=|\son[a-z]+=/i);
});

test('a user can delete the account, the owner cannot', () => {
  const user = accountPage({ name: 'G', email: 'g@example.net', role: 'user' }, { linked: [] });
  assert.match(user, /data-endpoint="\/api\/auth\/delete-user"[^>]*data-confirm="Delete your sign-in account/);
  assert.match(user, /<span class="badge">User<\/span>/);
  const owner = accountPage({ name: 'O', email: 'o@example.com', role: 'owner' }, { linked: [] });
  assert.doesNotMatch(owner, /delete-user/);
  assert.match(owner, /<span class="badge">Owner<\/span>/);
});
