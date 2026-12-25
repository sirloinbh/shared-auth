# Disable Better Auth's update-user endpoint (#139)

`POST /api/auth/update-user` stored `name` and `image` as sent, so a signed-in user could skip the name check of `/account/profile` and set an image on any host (apps allow `img-src https:`).

| File | Change |
|---|---|
| `backend/src/auth.ts` | `disabledPaths: ['/update-user']`. The pages use `/account/profile` and `/account/avatar`, which are not affected |
| `backend/test/open-signup.test.ts` | `update-user` answers 404 and a 61-character name and an outside image URL change nothing |
| `README.md` | Profile and plan notes say the endpoint is disabled |
