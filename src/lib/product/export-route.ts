import { requireStaff } from '@/lib/access/server';
import { UUID_PATTERN } from '@/lib/training/validation';
import { productModulesEnabled } from './config';
import { matrixCsv, resultsCsv, type ActivityResults, type LearningMatrix } from './results';

const HEADERS = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
const KINDS = ['assignment', 'assessment', 'feedback', 'matrix'];

/**
 * CSV of one results table (or the offering's learning matrix). The permission is checked by the database function that
 * returns the rows; the download is written to the audit log BEFORE the file is handed out, so a file never leaves unlogged.
 */
export async function exportResults(portal: 'admin' | 'trainer', offering: string, kind: string, target: string): Promise<Response> {
  if (!productModulesEnabled() || !KINDS.includes(kind) || !UUID_PATTERN.test(offering) || !UUID_PATTERN.test(target) || (kind === 'matrix' && target !== offering)) return new Response(null, { status: 404, headers: HEADERS });
  const { db } = await requireStaff(portal === 'admin' ? 'learning.manage' : 'trainer.portal');
  let csv: string, rows: number;
  if (kind === 'matrix') {
    const { data, error } = await db.rpc('learning_matrix', { target_offering: offering });
    if (error?.code === '42501') return new Response(null, { status: 403, headers: HEADERS });
    if (error || !data || !Array.isArray(data.rows)) return new Response('تعذر استخراج التقرير', { status: 503, headers: HEADERS });
    csv = matrixCsv(data as LearningMatrix); rows = data.rows.length;
  } else {
    const { data, error } = await db.rpc('activity_results', { kind, target_id: target });
    if (error?.code === '42501') return new Response(null, { status: 403, headers: HEADERS });
    if (error?.code === '22023') return new Response(null, { status: 404, headers: HEADERS });
    if (error || !data || !Array.isArray(data.rows)) return new Response('تعذر استخراج النتائج', { status: 503, headers: HEADERS });
    csv = resultsCsv(data as ActivityResults); rows = kind === 'feedback' ? Number(data.summary?.responses ?? 0) : data.rows.length;
  }
  const logged = await db.rpc('learning_export_log', { kind, target_id: target, row_count: rows });
  if (logged.error?.code === '42501') return new Response(null, { status: 403, headers: HEADERS });
  if (logged.error?.code === 'PT429') return new Response('تجاوزت حد التنزيلات المؤقت. أعد المحاولة بعد دقائق.', { status: 429, headers: HEADERS });
  if (logged.error) return new Response('تعذر تسجيل التنزيل في سجل التدقيق، لذا لم يُصدَّر الملف.', { status: 503, headers: HEADERS });
  return new Response(csv, { headers: { ...HEADERS, 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="raz-${kind}-${target}.csv"` } });
}
