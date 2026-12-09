import 'server-only';
import { anonymousSupabase } from '@/lib/supabase/anonymous';
import { normalizeCertificateCode, type PublicVerification } from './certificates';

export type VerificationResult = { kind: 'invalid' } | { kind: 'not_found' } | { kind: 'found'; value: PublicVerification } | { kind: 'unavailable' };

/** Public lookup by code. certificate_verify is granted to everyone and ignores who asks, so it runs without any session. */
export async function verifyCertificate(input: unknown): Promise<VerificationResult> {
  const code = normalizeCertificateCode(input);
  if (!code) return { kind: 'invalid' };
  const db = anonymousSupabase();
  if (!db) return { kind: 'unavailable' };
  const { data, error } = await db.rpc('certificate_verify', { code });
  if (error) return { kind: 'unavailable' };
  if (!data) return { kind: 'not_found' };
  return { kind: 'found', value: data as PublicVerification };
}
