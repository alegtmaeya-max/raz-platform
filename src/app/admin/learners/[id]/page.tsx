import Link from 'next/link';
import { formatRange } from '@/lib/format/range';
import { notFound } from 'next/navigation';
import { requireStaff } from '@/lib/access/server';
import { makkahDate } from '@/components/training/display';
import { UUID_PATTERN } from '@/lib/training/validation';
import { ENROLLMENT_LABELS, staffRolesLabel } from '@/lib/learners/input';
import { SectionTabs } from '@/components/ui/section-tabs';
import { personLinks } from '@/lib/access/navigation';
import { productModulesEnabled } from '@/lib/product/config';
import '@/components/users/user-admin.css';
export const metadata = { title: 'متدرب' };
export const dynamic = 'force-dynamic';
type Cell = { status: string; attempts?: number; score?: number | null; full?: number | null; passed?: boolean | null; last_at?: string | null };
type Detail = {
  profile: { staff_roles: string[]; id: string; full_name: string | null; email: string | null; phone: string | null; status: string; created_at: string; last_sign_in_at: string | null };
  enrollments: Array<{ id: string; status: string; created_at: string; offering_id: string; course_title: string; starts_at: string; ends_at: string;
    attendance: Array<{ session_id: string; title: string; starts_at: string; ends_at: string; recorded: boolean; attended_seconds: number; scheduled_seconds: number }>;
    assignments: Array<{ id: string; title: string; full: number; cell: Cell }>; assessments: Array<{ id: string; title: string; cell: Cell }>;
    certificates: Array<{ id: string; status: string; issued_at: string; verification_code: string }> }>;
  tickets: Array<{ id: string; subject: string; status: string; created_at: string; updated_at: string }>;
};
const CELL: Record<string, string> = { not_submitted: 'لم يسلّم', awaiting: 'بانتظار التصحيح', needs_revision: 'يحتاج تعديل', approved: 'معتمد', not_started: 'لم يبدأ', in_progress: 'جارٍ', passed: 'ناجح', failed: 'لم يجتز' };
const TICKET: Record<string, string> = { open: 'مفتوحة', waiting: 'بانتظار المتدرب', closed: 'مغلقة' };
const number = (n: number) => n.toLocaleString('ar-SA-u-nu-latn');
const minutes = (seconds: number) => `${number(Math.round(seconds / 60))} د`;
const score = (cell: Cell, full?: number | null) => cell.score === null || cell.score === undefined ? '—' : `${number(cell.score)} من ${number(full ?? cell.full ?? 0)}`;

export default async function LearnerPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID_PATTERN.test(id)) notFound();
  const { db, context } = await requireStaff('registrations.manage');
  const { data, error } = await db.rpc('learner_detail', { target: id });
  if (error?.code === '22023') notFound();
  const detail = data as Detail | null;
  if (error || !detail?.profile) throw new Error('Learner could not be loaded');
  const { profile } = detail;
  return <><div className="page-heading"><span className="eyebrow"><Link href="/admin/learners">المتدربون</Link></span><h1>{profile.full_name || 'حساب دون اسم'}</h1>
    <p>{profile.email ? <bdi>{profile.email}</bdi> : 'لا بريد'}{profile.phone ? <>، <bdi>{profile.phone}</bdi></> : null}، {profile.status === 'active' ? 'نشط' : 'معطّل'}{profile.staff_roles.length > 0 ? `، فريق العمل: ${staffRolesLabel(profile.staff_roles)}` : ''}
      {'، '}{profile.last_sign_in_at ? `آخر دخول: ${makkahDate(profile.last_sign_in_at)}` : 'لم يدخل بعد'}</p></div>
    <SectionTabs label="ملف الشخص" tabs={personLinks(context, productModulesEnabled(), profile.id)} current={`/admin/learners/${profile.id}`} />
    <section className="panel" aria-labelledby="enrollments-h"><h2 id="enrollments-h">التسجيلات</h2>
      {detail.enrollments.length ? detail.enrollments.map(e => <article key={e.id} className="panel" aria-label={e.course_title}>
        <h3>{e.course_title}</h3>
        <p className="hint">{formatRange(e.starts_at, e.ends_at)}، {ENROLLMENT_LABELS[e.status] ?? e.status}، سُجّل في {makkahDate(e.created_at)}</p>
        <h4>الحضور</h4>
        {e.attendance.length ? <ul>{e.attendance.map(a => <li key={a.session_id}>{a.title} ({makkahDate(a.starts_at)}): {a.recorded ? `${minutes(a.attended_seconds)} من ${minutes(a.scheduled_seconds)}` : 'لم يُسجَّل حضور'}</li>)}</ul> : <p className="hint">لا جلسات.</p>}
        <h4>الواجبات</h4>
        {e.assignments.length ? <ul>{e.assignments.map(a => <li key={a.id}>{a.title}: {CELL[a.cell.status] ?? a.cell.status}{a.cell.score !== undefined && a.cell.score !== null ? ` — ${score(a.cell, a.full)}` : ''}</li>)}</ul> : <p className="hint">لا واجبات.</p>}
        <h4>الاختبارات</h4>
        {e.assessments.length ? <ul>{e.assessments.map(a => <li key={a.id}>{a.title}: {CELL[a.cell.status] ?? a.cell.status}{a.cell.score !== undefined && a.cell.score !== null ? ` — ${score(a.cell)}` : ''}{a.cell.attempts ? `، محاولات: ${number(a.cell.attempts)}` : ''}</li>)}</ul> : <p className="hint">لا اختبارات.</p>}
        <h4>الشهادات</h4>
        {e.certificates.length ? <ul>{e.certificates.map(c => <li key={c.id}>{c.status === 'issued' ? 'صادرة' : 'مسحوبة'} في {makkahDate(c.issued_at)}، رمز التحقق <bdi>{c.verification_code}</bdi></li>)}</ul> : <p className="hint">لا شهادة.</p>}
      </article>) : <p>لا تسجيلات بعد.</p>}
    </section>
    <section className="panel" aria-labelledby="tickets-h"><h2 id="tickets-h">تذاكر الدعم</h2>
      {detail.tickets.length ? <ul>{detail.tickets.map(t => <li key={t.id}>{t.subject} — {TICKET[t.status] ?? t.status}، {makkahDate(t.updated_at)}</li>)}</ul> : <p>لا تذاكر.</p>}</section></>;
}
