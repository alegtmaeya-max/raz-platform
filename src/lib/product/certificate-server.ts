import 'server-only';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import QRCode from 'qrcode';
import { requireLearner } from '@/lib/access/server';
import { serverSupabase } from '@/lib/supabase/server';
import { productModulesEnabled } from './config';
import { normalizeCertificateCode, type LearnerCertificate, type PublicVerification } from './certificates';

export async function readMyCertificates(): Promise<LearnerCertificate[]> {
  if (!productModulesEnabled()) notFound();
  const { db } = await requireLearner();
  const { data, error } = await db.rpc('certificate_mine');
  if (error || !Array.isArray(data)) throw new Error('Certificates unavailable');
  return data as LearnerCertificate[];
}

export type VerificationResult = { kind: 'invalid' } | { kind: 'not_found' } | { kind: 'found'; value: PublicVerification } | { kind: 'unavailable' };

export async function verifyCertificate(input: unknown): Promise<VerificationResult> {
  const code = normalizeCertificateCode(input);
  if (!code) return { kind: 'invalid' };
  const db = await serverSupabase();
  if (!db) return { kind: 'unavailable' };
  const { data, error } = await db.rpc('certificate_verify', { code });
  if (error) return { kind: 'unavailable' };
  if (!data) return { kind: 'not_found' };
  return { kind: 'found', value: data as PublicVerification };
}

/** Absolute verification URL on the host that served this request (Vercel sets a trusted Host). */
export async function verificationUrl(code: string): Promise<string> {
  const list = await headers();
  const host = list.get('x-forwarded-host') ?? list.get('host') ?? '';
  const safeHost = /^[a-z0-9.-]+(:\d{2,5})?$/i.test(host) ? host : 'localhost:3000';
  const proto = safeHost.startsWith('localhost') ? 'http' : 'https';
  return `${proto}://${safeHost}/verify?code=${encodeURIComponent(code)}`;
}

export async function qrSvg(url: string): Promise<string> {
  return QRCode.toString(url, { type: 'svg', errorCorrectionLevel: 'M', margin: 1, color: { dark: '#1f2a37', light: '#ffffff' } });
}
