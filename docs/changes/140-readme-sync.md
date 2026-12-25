# Bring the README in step with the code (#140)

| File | Change |
|---|---|
| `README.md` | Adds `POST /account/avatar` and `GET /avatars/:id` (and its long `Cache-Control`) to the endpoint table; says the healthcheck runs every 60 s; lists all five sign-in outcomes; adds `/assets/forms.js`; says the profile image can be uploaded; says what the database really holds and what is lost with it |
| `backend/src/app.ts`, `backend/src/pages.ts`, `backend/src/signup-limit.ts` | Comments only: healthcheck interval, `forms.js` name, the rate limit being in the database |
