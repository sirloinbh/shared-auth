// `npm run migrate:ci` (#199): the built migration, as the container runs it at each start, with test values for the settings
// loadConfig needs. The central CI sets DATABASE_URL to an empty database and runs this twice.
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set');
Object.assign(process.env, {
  BETTER_AUTH_URL: 'http://localhost:3110',
  ROOT_DOMAIN: 'daysofme.com',
  BETTER_AUTH_SECRET: 'test-secret-that-is-long-enough-for-better-auth-0123456789',
  ALLOWED_EMAILS: 'owner@example.com',
  GITHUB_CLIENT_ID: 'gh-id',
  GITHUB_CLIENT_SECRET: 'gh-secret',
  GOOGLE_CLIENT_ID: 'go-id',
  GOOGLE_CLIENT_SECRET: 'go-secret',
});
await import('../dist/migrate.js');
