import Link from 'next/link';
import { count } from '@/lib/format/plural';
import { notFound } from 'next/navigation';
import { requireStaff } from '@/lib/access/server';
import { productModulesEnabled } from '@/lib/product/config';
import { UUID_PATTERN } from '@/lib/training/validation';
import type { DashboardRow } from '@/lib/enrollments/input';
import { OfferingsTable } from '@/components/enrollments/offerings-table';
import '@/components/users/user-admin.css';
import { readInterestCount } from '@/lib/learner/interest-count';
export const metadata = { title: 'تقرير الدورة' };
export const dynamic = 'force-dynamic';
type CourseReport = { generated_at: string; course: { id: string; title: string };
  summary: { offerings: number; enrolled: number; total_capacity: number; weighted_occupancy: number | null; max_occupancy: number | null; min_occupancy: number | null; completion_percent: number | null; certificates: number; rating_average: number | null; rating_responses: number };
  rows: DashboardRow[] };
const n = (value: number) => value.toLocaleString('ar-SA-u-nu-latn');
const pct = (value: number | null) => (value === null ? '—' : `${value.toLocaleString('ar-SA-u-nu-latn', { maximumFractionDigits: 1 })}%`);

export default async function CourseReportPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!productModulesEnabled() || !UUID_PATTERN.test(id)) notFound();
  const { db } = await requireStaff('registrations.manage');
  const { data, error } = await db.rpc('course_report', { target_course: id });
  if (error?.code === '22023') notFound();
  const report = data as CourseReport | null;
  if (error || !report || !report.summary || !Array.isArray(report.rows)) throw new Error('Course report could not be loaded');
  const s = report.summary;
  const interest = await readInterestCount(db, id);
  return <><div className="page-heading"><span className="eyebrow"><Link href="/admin/enrollments">التسجيل والدفعات</Link></span><h1>تقرير الدورة: {report.course.title}</h1>
    <p>تجميع كل دفعات الدورة (المنشورة والمغلقة والمؤرشفة).</p>
    <p className="actions no-print"><Link className="button secondary" href={`/admin/training/courses/${id}`}>إدارة الدورة</Link></p></div>
    <section aria-label="ملخص الدورة" className="report-summary">
      <div className="enrollment-card"><span>عدد الدفعات</span><strong>{n(s.offerings)}</strong></div>
      <div className="enrollment-card"><span>إجمالي المسجلين</span><strong>{n(s.enrolled)}</strong><span>بانتظار أو نشط أو مكتمل</span></div>
      <div className="enrollment-card"><span>الإشغال المرجّح</span><strong>{pct(s.weighted_occupancy)}</strong><span>{count(s.enrolled, 'enrollment')} من {count(s.total_capacity, 'seat')}</span></div>
      <div className="enrollment-card"><span>أعلى / أدنى إشغال</span><strong>{pct(s.max_occupancy)} / {pct(s.min_occupancy)}</strong><span>بين الدفعات</span></div>
      <div className="enrollment-card"><span>نسبة الإتمام</span><strong>{pct(s.completion_percent)}</strong><span>مكتمل من غير الملغى</span></div>
      {interest !== null && <div className="enrollment-card"><span>طلبوا إبلاغهم بموعد جديد</span><strong>{n(interest)}</strong><span>مؤشر طلب على الدورة</span></div>}
      <div className="enrollment-card"><span>الشهادات الصادرة</span><strong>{n(s.certificates)}</strong></div>
      <div className="enrollment-card"><span>متوسط تقييم التجربة</span><strong>{s.rating_average === null || !s.rating_responses ? '—' : `${s.rating_average.toLocaleString('ar-SA-u-nu-latn', { maximumFractionDigits: 1 })} / 5`}</strong><span>{s.rating_responses ? `(${count(s.rating_responses, 'rating')})` : 'لا تقييمات بعد'}</span></div>
    </section>
    <h2>دفعات الدورة</h2>
    {report.rows.length ? <OfferingsTable rows={report.rows} serverNow={report.generated_at} caption="دفعات الدورة" courseColumn={false} /> : <p>لا دفعات منشورة لهذه الدورة بعد.</p>}
  </>;
}
