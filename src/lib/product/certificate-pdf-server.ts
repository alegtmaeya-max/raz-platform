import 'server-only';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { serverSupabase } from '@/lib/supabase/server';
import { unsupportedCharacters, type FontBytes } from './arabic-pdf';
import { renderCertificatesPdf, type PdfCertificate } from './certificate-pdf';
import type { CertificateSnapshot } from './certificates';

type Db = NonNullable<Awaited<ReturnType<typeof serverSupabase>>>;
export type StoredCertificate = { status: 'issued' | 'revoked'; certificate_number: string | null; verification_code: string; issued_at: string; snapshot: CertificateSnapshot };

const FONT_DIR = path.join(process.cwd(), 'src', 'lib', 'product', 'pdf-fonts');
let fontCache: Promise<FontBytes> | null = null;
/** The fonts ship with the PDF routes (outputFileTracingIncludes in next.config.ts). Read once per server instance. */
export function pdfFontBytes(): Promise<FontBytes> {
  const read = async (script: string, weight: string) => new Uint8Array(await readFile(path.join(FONT_DIR, `ibm-plex-sans-arabic-${script}-${weight}-normal.woff`)));
  fontCache ??= (async () => ({ arabic: { regular: await read('arabic', '400'), bold: await read('arabic', '700') }, latin: { regular: await read('latin', '400'), bold: await read('latin', '700') } }))()
    .catch((error) => { fontCache = null; throw error; });
  return fontCache;
}

export function pdfCertificateOf(c: StoredCertificate, verifyUrl: string): PdfCertificate {
  const s = c.snapshot;
  return { learnerName: s.learner_name, courseTitle: s.course_title, startsAt: s.offering_starts_at, endsAt: s.offering_ends_at, issuedAt: c.issued_at, number: c.certificate_number,
    code: c.verification_code, revoked: c.status === 'revoked', hours: s.hours, template: s.template?.content ?? null, verifyUrl };
}

const HEADERS = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
const text = (status: number, body: string) => new Response(body, { status, headers: { ...HEADERS, 'Content-Type': 'text/plain; charset=utf-8' } });

function printedTexts(items: PdfCertificate[]): string {
  const parts: string[] = [];
  for (const c of items) {
    parts.push(c.learnerName, c.courseTitle, c.number ?? '', c.code);
    if (c.template) parts.push(c.template.title, c.template.body.replace(/\{[^}]*\}/g, ''), c.template.institution_name, c.template.license_number ?? '', ...c.template.signatories.flatMap((s) => [s.name, s.title]));
  }
  return parts.join(' ');
}

/** Builds the PDF response for already-authorized certificates. Refuses, in Arabic, rather than print empty boxes or a sheet without its images. */
export async function certificatePdfResponse(db: Db, items: PdfCertificate[], filename: string): Promise<Response> {
  const fonts = await pdfFontBytes();
  const bad = unsupportedCharacters(printedTexts(items), fonts);
  if (bad.length > 0) return text(422, `تعذر إنشاء ملف PDF لأن النص يحتوي على رموز غير مدعومة: ${bad.slice(0, 5).join(' ')}. اطبع الشهادة من المتصفح بدلًا من ذلك.`);
  const ids = [...new Set(items.flatMap((c) => c.template ? [c.template.logo_asset_id, ...c.template.signatories.map((s) => s.asset_id)] : []).filter((id): id is string => !!id))];
  const images = new Map<string, Uint8Array>();
  const loaded = await Promise.all(ids.map(async (id) => {
    const { data, error } = await db.rpc('certificate_asset_read', { target: id });
    return !error && data && typeof data.data_base64 === 'string' && data.content_type === 'image/webp' ? [id, new Uint8Array(Buffer.from(data.data_base64, 'base64'))] as const : null;
  }));
  for (const entry of loaded) if (entry) images.set(entry[0], entry[1]);
  if (images.size !== ids.length) return text(503, 'تعذر تحميل صور قالب الشهادة. أعد المحاولة بعد قليل.');
  const defaultLogo = new Uint8Array(await readFile(path.join(process.cwd(), 'public', 'raz-logo.png')));
  const bytes = await renderCertificatesPdf(items, { fonts, defaultLogo, images });
  return new Response(Buffer.from(bytes), { headers: { ...HEADERS, 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${filename}"` } });
}

export const pdfError = text;
export const pdfHeaders = HEADERS;
