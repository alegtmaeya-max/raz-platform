export const QA_PREVIEW_BRANCH = 'codex/m2-training-management-qa';
export const RELEASE_INTEGRATION_BRANCH = 'codex/release-integration-20261108';
/** Preview branches that must only ever build against the isolated QA database. */
export const QA_PREVIEW_BRANCHES: readonly string[] = [QA_PREVIEW_BRANCH, RELEASE_INTEGRATION_BRANCH];
export const QA_SUPABASE_URL = 'https://vnfhcqqadwwusesrqjwi.supabase.co';

type DeploymentTarget = {
  commitRef?: string;
  supabaseUrl?: string;
};

export function assertSafeDeploymentTarget({ commitRef, supabaseUrl }: DeploymentTarget) {
  if (!commitRef || !QA_PREVIEW_BRANCHES.includes(commitRef)) return;

  let actualUrl: URL;
  try {
    actualUrl = new URL(supabaseUrl ?? '');
  } catch {
    throw new Error(`QA preview must use Supabase project vnfhcqqadwwusesrqjwi; NEXT_PUBLIC_SUPABASE_URL is missing or invalid.`);
  }

  const expectedUrl = new URL(QA_SUPABASE_URL);
  const hasUnexpectedSuffix =
    (actualUrl.pathname !== '' && actualUrl.pathname !== '/') ||
    actualUrl.search !== '' ||
    actualUrl.hash !== '' ||
    actualUrl.username !== '' ||
    actualUrl.password !== '';

  if (actualUrl.origin !== expectedUrl.origin || hasUnexpectedSuffix) {
    throw new Error(`QA preview must use Supabase project vnfhcqqadwwusesrqjwi; refusing to build against another database.`);
  }
}
