// Who runs the service, for the terms and the privacy policy (#116, project-standards#1323). The values come from
// settings (SSM), not from the repo. A missing one shows as "[not set]" and marks both pages as a draft.

export type LegalInfo = { operator: string | null; officerName: string | null; contactEmail: string | null };

/** Reads OPERATOR_NAME, PRIVACY_OFFICER_NAME and PRIVACY_CONTACT_EMAIL; empty means not set. */
export function loadLegal(env: NodeJS.ProcessEnv = process.env): LegalInfo {
  const read = (key: string) => env[key]?.trim().slice(0, 200) || null;
  return { operator: read('OPERATOR_NAME'), officerName: read('PRIVACY_OFFICER_NAME'), contactEmail: read('PRIVACY_CONTACT_EMAIL') };
}

/** The names of the settings that are still empty. The pages say "draft" while this is not empty. */
export function missingLegal(legal: LegalInfo): string[] {
  const names: [keyof LegalInfo, string][] = [['operator', 'OPERATOR_NAME'], ['officerName', 'PRIVACY_OFFICER_NAME'], ['contactEmail', 'PRIVACY_CONTACT_EMAIL']];
  return names.filter(([key]) => !legal[key]).map(([, env]) => env);
}
