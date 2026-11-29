# #82 Key icon on the passkey sign-in button

Issue: https://github.com/sirloinbh/shared-auth/issues/82 (parent #32).

## Purpose

On `/sign-in` the GitHub and Google buttons carry their marks, while "Sign in with a passkey" was text only (user review of 2026-11-28, item 3).

## Changes

- `backend/src/pages.ts`: a `KEY_MARK` inline SVG, the Lucide `key-round` icon from `lucide-static` 0.460.0 (ISC license, the source and license noted next to it). It uses `class="mark"`, `aria-hidden="true"`, and `currentColor` for the stroke, so it follows the text color in light and dark mode. The sign-in passkey button shows it before its label; the accessible name stays "Sign in with a passkey".
- `/account` is unchanged: its "Add a passkey" and "Remove" buttons are small text buttons like "Link Google" and "Unlink", which carry no marks either.
- No new script or style: the page stays free of inline code (#38), and `.mark` already sizes the icon.

## Verification

- `backend/`: `npm run typecheck` passes; `npm test` 76 of 76 pass (new test: the passkey button contains the mark in `currentColor` followed by "Sign in with a passkey"). The issue names `npm run check`, which this repo does not have; typecheck and test are its checks.
- Screenshots of the rendered page (the page HTML and stylesheet served locally, scripts left out): [light](82-screenshots/sign-in-light.png), [dark](82-screenshots/sign-in-dark.png).
