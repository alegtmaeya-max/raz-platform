import Link from 'next/link';
import { formatRange } from '@/lib/format/range';
import { notFound } from 'next/navigation';
import { requireStaff } from '@/lib/access/server';
import { productModulesEnabled } from '@/lib/product/config';
import { UUID_PATTERN } from '@/lib/training/validation';
import { makkahDate } from '@/components/training/display';
import type { OfferingReport } from '@/lib/enrollments/input';
import { ReportView } from '@/components/enrollments/report-view';
import '@/components/users/user-admin.css';
export const metadata = { title: 'تقرير الدفعة' };
export const dynamic = 'force-dynamic';

export default async function OfferingReportPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!productModulesEnabled() || !UUID_PATTERN.test(id)) notFound();
  const { db } = await requireStaff('registrations.manage');
  const { data, error } = await db.rpc('offering_report', { target_offering: id });
  if (error?.code === '22023') notFound();
  const report = data as OfferingReport | null;
  if (error || !report || !report.offering || !Array.isArray(report.roster)) throw new Error('Offering report could not be loaded');
  return <><div className="page-heading"><span className="eyebrow"><Link href="/admin/enrollments">التسجيل والدفعات</Link></span><h1>تقرير الدفعة: {report.offering.course_title}</h1>
    <p>{formatRange(report.offering.starts_at, report.offering.ends_at)}، أُعدّ {makkahDate(report.generated_at)}</p>
    <p className="actions no-print"><a className="button secondary" href={`/admin/enrollments/${id}/export`}>تصدير الكشف CSV</a>
      <Link className="button secondary" href={`/admin/enrollments/${id}/print`}>نسخة للطباعة</Link>
      <Link className="button secondary" href={`/admin/training/offerings/${id}`}>إدارة الدفعة</Link>
      <Link className="button secondary" href={`/admin/enrollments/courses/${report.offering.course_id}`}>تقرير الدورة</Link></p></div>
    <ReportView report={report} /></>;
}
