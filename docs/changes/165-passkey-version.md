# Keep better-auth and its passkey plugin on one version (#165)

Issue: https://github.com/sirloinbh/shared-auth/issues/165

A Dependabot security update raised `better-auth` alone to 1.7.31, so the passkey plugin (1.7.15), the emergency way in, runs on a second copy of the auth core.

| File | Change |
|---|---|
| `backend/package.json`, `backend/package-lock.json` | The plugin on 1.7.31, one auth core, one `better-call` |
| `backend/test/versions.test.ts` | Fails when the two versions differ, or the lockfile holds a second auth core or `better-call` |
| `README.md` | Names version 1.7.31 |
| `AGENTS.project.md` | The dependency rule says what Dependabot merges by itself (ADR-0037) and what needs the user |

The plugin went to 1.7.30 with #186, which still left two cores, and now to 1.7.31 (owner's yes of 2026-12-30; the 14-day rule was met on 2027-01-01 19:09 UTC).

## Lockfile

`npm install --save-exact --ignore-scripts @better-auth/passkey@1.7.31` alone also brought in `@better-auth/core` 1.7.32, which was not 14 days old, as a second core. The lockfile therefore keeps the copies `better-auth` already used, core 1.7.31 and `better-call` 1.4.6, as the only ones, and `npm ci` accepts it. Check this at the next update too: `npm ls @better-auth/core better-call`.

## Going back

Revert the merge in a new PR. The plugin returns to 1.7.30; GitHub and Google sign-in do not use it.
