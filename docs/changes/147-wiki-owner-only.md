# The wiki as an owner-only site (#147)

The study notes wiki moves behind the shared sign-in (sirloinbh/develop-skill#103). An unknown name counts as open here, so once sign-up is open any user could pass the session check for `wiki`.

| File | Change |
| --- | --- |
| `backend/src/apps.ts` | `wiki` ("Study Notes Wiki"), mode `owner-only`. It comes from the registry list `sites` (project-standards#1760) |
| `backend/test/app-mode.test.ts` | The wiki refuses a guest (403) and admits the owner (200); a return address under `wiki.daysofme.com` is owner-only |

The wiki's own gate also checks the owner role, so either check alone keeps other users out.
