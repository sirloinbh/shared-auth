# Link back to the app from the account page (#158)

Issue: https://github.com/sirloinbh/shared-auth/issues/158

The apps open `/account?returnTo=<app address>`, but the page dropped the value, so a user of an installed app had no way back.

| File | Change |
|---|---|
| `backend/src/app.ts` | `GET /account` reads `returnTo` through `safeReturnTo` and keeps it through the sign-in redirect |
| `backend/src/pages.ts`, `backend/src/styles.ts` | "Back to <app>" at the top; every action, a new sign-in, linking and the consent link keep the address |
| `backend/test/account.test.ts` | The link, all `data-done` targets, a refused Google link, refused addresses, and the sign-in redirect |
| `README.md` | "Pages and endpoints" |

Choices:

- With a `returnTo` the actions use this page's absolute address, because Better Auth accepts only some characters in a relative callback address.
- Deleting the account still ends at the plain `/sign-in`: there is no account to come back to.

## Verification

- Chrome (headless), 500 and 1100 pixels wide, with a sample user: the link stands above the name and its long app name fits.
- Not checked: an installed app on a phone.
