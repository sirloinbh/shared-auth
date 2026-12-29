# Record consent only for the version the user saw (#154, #164)

Issues: https://github.com/sirloinbh/shared-auth/issues/154, https://github.com/sirloinbh/shared-auth/issues/164

The consent buttons sent no version, so a page opened before a `CONSENT_VERSION` change recorded acceptance of a text the user had not seen, and withdrawing the sensitive-data consent could do the same. The account page showed an old consent as if it still counted. Two rules had no effective test: the sensitive-data gate over HTTP, and the user fields only the server may set.

| File | Change |
|---|---|
| `backend/src/app.ts` | `POST /account/consent` takes the version shown and answers 409 for another one; `{ withdraw: true }` ends only the sensitive-data consent; all writes are in one transaction |
| `backend/src/pages.ts` | The buttons send the version; the account page says when a new version needs consent |
| `backend/test/consent.test.ts` | Stale page, withdrawal, rollback, account page, and an open app with sensitive data |
| `backend/test/open-signup.test.ts` | The role test posts to `/account/profile` (it posted to the disabled `update-user`); `input: false` on every server-set field |
| Other tests | Send the version |
| `README.md` | "Consent gate" |

Choices:

- A withdrawal needs no version, because it accepts nothing and must be possible at any time. After a version change the consent page offers it without accepting the new version first.
- A consent page that is open while this change is deployed sends no version, so its button asks for a reload once.
- The owner needs no consent, so the owner's account page never asks for one.
- For #164 the test adds an open app with sensitive data to the app list, so `createApp` needs no new option.

## Verification

- Removing the `sensitive` argument from the gate call, and passing extra fields through `checkProfile`, each made a test fail.
- Not checked: the transaction against PostgreSQL. The tests use the in-memory adapter, which can roll back; Better Auth turns transactions on for a `pg` pool.
