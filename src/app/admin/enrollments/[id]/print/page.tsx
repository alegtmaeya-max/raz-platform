import { notFound } from 'next/navigation';
import { formatRange } from '@/lib/format/range';
import { requireStaff } from '@/lib/access/server';
import { productModulesEnabled } from '@/lib/product/config';
import { UUID_PATTERN } from '@/lib/training/validation';
import { makkahDate } from '@/components/training/display';
import type { OfferingReport } from '@/lib/enrollments/input';
import { ReportView } from '@/components/enrollments/report-view';
import { PrintButton } from '@/components/product/print-button';
import '@/components/users/user-admin.css';
export const metadata = { title: 'تقرير الدفعة — نسخة للطباعة' };
export const dynamic = 'force-dynamic';

/** Printing is an export: opening this page is audited (enrollments.report_printed) and rate limited by the database. */
export default async function OfferingReportPrint({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!productModulesEnabled() || !UUID_PATTERN.test(id)) notFound();
  const { db } = await requireStaff('registrations.manage');
  const { data, error } = await db.rpc('offering_report_export', { target_offering: id, export_kind: 'print' });
  if (error?.code === '22023') notFound();
  if (error?.code === 'PT429') return <p role="alert" className="notice">تم تجاوز عدد مرات الطباعة والتصدير المسموح. حاول بعد قليل.</p>;
  const report = data as OfferingReport | null;
  if (error || !report || !report.offering || !Array.isArray(report.roster)) throw new Error('Offering report could not be loaded');
  return <><div className="page-heading"><h1>تقرير الدفعة</h1><p><strong>{report.offering.course_title}</strong>، {formatRange(report.offering.starts_at, report.offering.ends_at)}</p>
    <p className="actions no-print"><PrintButton /></p></div>
    <ReportView report={report} printed={report.generated_at} /></>;
}
