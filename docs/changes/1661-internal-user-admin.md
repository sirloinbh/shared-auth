# Internal user search, detail and session revoke (project-standards#1661)

Three routes on the internal API (bearer internal-api-token, private network only, 404 through the proxy), for the admin users screen (#1619):

- `GET /internal/users?q=&limit=`: search by email (contains, case-insensitive) or exact id; newest first; limit 1-50 (default 20).
- `GET /internal/users/:id`: profile, sign-in methods, passkey count, consents, plan, suspended state and active session count. No app content, IPs or tokens.
- `POST /internal/users/:id/sessions/revoke`: deletes every session and emits `account.sessions_revoked`.

The contract is on project-standards#1661. Tests: `backend/test/internal-users.test.ts`.
