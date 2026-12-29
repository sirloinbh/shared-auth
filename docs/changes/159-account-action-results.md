# Show the result of account page actions where the user is looking (#159)

Issue: https://github.com/sirloinbh/shared-auth/issues/159

Saving the profile left the button off and the old name in the heading, because going from `/account` to `/account#profile` does not load the page. A dropped connection left the control off with no message, and every error appeared below the whole page.

| File | Change |
|---|---|
| `backend/src/pages.ts` | Shared helpers in `/assets/pages.js` (`run`, `request`, `showError`, `leave`), used by the three scripts; an error line in the Profile, Sign-in, Devices and Delete sections; a link error is shown in Sign-in |
| `backend/test/page-scripts.test.ts` | Runs the three scripts in one context with a stubbed document, location and fetch |
| `README.md` | "Page look" |

## Verification

- Chrome with the real app on localhost, an in-memory database and a mocked GitHub account: a saved name showed in the heading with the button on; a file that is not an image showed its error in Profile, in view; `/account?error=...` showed the message in Sign-in, in view.
- Not checked: Firefox and Safari, a phone, and a real passkey.
