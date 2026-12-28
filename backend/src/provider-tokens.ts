/** Removes the provider tokens stored before the account hooks left them out (#161). Changes nothing on a later run. */
export const CLEAR_PROVIDER_TOKENS_SQL = `update account set "accessToken" = null, "refreshToken" = null, "idToken" = null
  where "accessToken" is not null or "refreshToken" is not null or "idToken" is not null`;
