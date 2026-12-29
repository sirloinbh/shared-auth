# Keep better-auth and its passkey plugin on one version (#165)

Issue: https://github.com/sirloinbh/shared-auth/issues/165

A Dependabot security update raised `better-auth` alone to 1.7.31, so the passkey plugin (1.7.15), the emergency way in, runs on a second copy of the auth core.

| File | Change |
|---|---|
| `backend/test/versions.test.ts` | Fails when the two versions differ, or the lockfile holds a second auth core or `better-call` |
| `README.md` | Names version 1.7.31 |
| `AGENTS.project.md` | The dependency rule says what Dependabot merges by itself (ADR-0037) and what needs the user |

Not done yet: raising the plugin to 1.7.31 in `package.json` and the lockfile. It waits for the owner's yes and the 14-day rule (from 2027-01-01 19:09 UTC). Until then the new test fails.
