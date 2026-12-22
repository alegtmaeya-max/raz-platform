import { requireStaff } from '@/lib/access/server';
import { UUID_PATTERN } from '@/lib/training/validation';
import { productModulesEnabled } from './config';
import { rosterCsv, type Roster } from './delivery';

const HEADERS = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };

/**
 * CSV of the trainer's roster of one offering. The database function that returns the rows decides who may read them (the assigned trainer only);
 * the download is written to the audit log BEFORE the file is handed out, so a file never leaves unlogged.
 */
export async function exportRoster(offering: string): Promise<Response> {
  if (!productModulesEnabled() || !UUID_PATTERN.test(offering)) return new Response(null, { status: 404, headers: HEADERS });
  const { db } = await requireStaff('trainer.portal');
  const { data, error } = await db.rpc('trainer_roster', { target_offering: offering });
  if (error?.code === '42501') return new Response(null, { status: 403, headers: HEADERS });
  if (error || !data || !Array.isArray(data.rows)) return new Response('تعذر استخراج كشف المتدربين', { status: 503, headers: HEADERS });
  const logged = await db.rpc('roster_export_log', { target_offering: offering, row_count: data.rows.length });
  if (logged.error?.code === '42501') return new Response(null, { status: 403, headers: HEADERS });
  if (logged.error?.code === 'PT429') return new Response('تجاوزت حد التنزيلات المؤقت. أعد المحاولة بعد دقائق.', { status: 429, headers: HEADERS });
  if (logged.error) return new Response('تعذر تسجيل التنزيل في سجل التدقيق، لذا لم يُصدَّر الملف.', { status: 503, headers: HEADERS });
  return new Response(rosterCsv(data as Roster), { headers: { ...HEADERS, 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="raz-roster-${offering}.csv"` } });
}
