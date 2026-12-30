# Accept every valid time zone and show account times in it (#160)

Issue: https://github.com/sirloinbh/shared-auth/issues/160

The profile refused UTC and Asia/Kolkata, because it compared with `Intl.supportedValuesOf`, which lists only one name per zone. The account page showed every time in Seoul time without saying so.

| File | Change |
|---|---|
| `backend/src/profile.ts` | `isTimeZone`: a name the runtime can format; offsets are refused |
| `backend/src/pages.ts` | Session and passkey times in the user's zone, named above each list; UTC in the suggestions |
| `backend/test/profile.test.ts` | UTC, Asia/Kolkata, offsets, an unknown name, and the rendered times |
| `README.md` | Account page and profile |

Choices:

- The zone name stands once above each list instead of in every row, so the rows stay short on a phone.
- A stored zone the runtime does not know falls back to Asia/Seoul instead of breaking the page.
- The dates of apps and payments stay as they were: they are plain dates that other services send.
