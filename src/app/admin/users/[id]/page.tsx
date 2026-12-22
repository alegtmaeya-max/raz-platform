import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireStaff } from '@/lib/access/server';
import { readRoles } from '@/lib/access/roles-server';
import { AccountControls } from '@/components/account-controls';
import { TrainerProfileForm, UserControls } from '@/components/users/user-controls';
import { TRAINER_BIO_MAX, TRAINER_SPECIALTY_MAX } from '@/lib/admin-users/input';
import { makkahDate } from '@/components/training/display';
import { SectionTabs } from '@/components/ui/section-tabs';
import { personLinks } from '@/lib/access/navigation';
import { productModulesEnabled } from '@/lib/product/config';
import '@/components/users/user-admin.css';
export const metadata = { title: 'حساب مستخدم' };
export const dynamic = 'force-dynamic';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
type Detail = {
  user: { user_id: string; full_name: string | null; email: string | null; phone: string | null; contact_phone?: string | null; status: string; status_reason: string | null; created_at: string; last_sign_in_at: string | null; must_change_password: boolean; banned: boolean };
  roles: Array<{ name: string; label: string; active: boolean; granted_at: string }>;
  trainer: { id: string; display_name: string; bio: string; specialty: string; active: boolean; version: number; profile_status?: 'approved' | 'pending' | 'returned' } | null;
  enrollments: Array<{ enrollment_id: string; course_title: string; starts_at: string; status: string; attendance_percent: number | null; certificate_status: string | null }>;
};
const PROFILE_STATUS = { approved: 'ملف معتمد', pending: 'تعديل بانتظار الاعتماد', returned: 'أُعيد للتعديل' } as const;
const ENROLLMENT: Record<string, string> = { pending: 'بانتظار التأكيد', active: 'نشط', cancelled: 'ملغى', completed: 'مكتمل' };

export default async function UserPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const { db, context } = await requireStaff('users.view');
  const { data, error } = await db.rpc('admin_users_detail', { target: id });
  if (error?.code === '22023') notFound();
  const detail = data as Detail | null;
  if (error || !detail?.user) throw new Error('User could not be loaded');
  const { roles } = await readRoles('users.view');
  const grantable = roles.filter((r) => r.active).map((r) => ({ name: r.name, label: r.label }));
  const isAdmin = context.roles.includes('system_admin');
  const canManage = isAdmin || context.permissions.includes('users.manage');
  const canRoles = isAdmin || context.permissions.includes('roles.manage');
  const u = detail.user, self = u.user_id === context.user_id, active = u.status === 'active', archived = u.status === 'archived';
  return <><div className="page-heading"><span className="eyebrow">المستخدمون</span><h1>{u.full_name || 'حساب دون اسم'}</h1>
    <p>{u.email ? <bdi>{u.email}</bdi> : 'لا بريد'}</p></div>
    <SectionTabs label="ملف الشخص" tabs={personLinks(context, productModulesEnabled(), id, detail.roles.length === 0)} current={`/admin/users/${id}`} />
    <p><Link href="/admin/users">← رجوع إلى المستخدمين</Link></p>
    <div className="user-detail-grid">
      <section className="panel"><h2>الحالة</h2><div className="user-meta">
        <span className={`role-badge ${active ? '' : 'disabled'}`}>{active ? 'نشط' : archived ? 'مؤرشف' : 'معطّل'}</span>
        {u.must_change_password && <span className="role-badge disabled">بانتظار تغيير كلمة المرور</span>}
        {detail.roles.length ? detail.roles.map((r) => <span className="role-badge" key={r.name}>{r.label}</span>) : <span className="hint">متدرب</span>}</div>
        <dl className="training-facts"><div><dt>أُنشئ</dt><dd>{makkahDate(u.created_at)}</dd></div>
          <div><dt>آخر دخول</dt><dd>{u.last_sign_in_at ? makkahDate(u.last_sign_in_at) : 'لم يدخل بعد'}</dd></div>
          {(u.contact_phone || u.phone) && <div><dt>الجوال</dt><dd><bdi>{u.contact_phone ?? u.phone}</bdi></dd></div>}
          {!active && u.status_reason && <div><dt>سبب التعطيل</dt><dd>{u.status_reason}</dd></div>}</dl>
        {detail.trainer && <><h3>ملف المدرب</h3>{detail.trainer.profile_status && <p><span className={`role-badge${detail.trainer.profile_status === 'approved' ? '' : ' disabled'}`}>{PROFILE_STATUS[detail.trainer.profile_status]}</span>{detail.trainer.profile_status !== 'approved' && <> <Link href="/admin/training/trainers">مراجعة الطلبات</Link></>}</p>}{canManage
          ? <TrainerProfileForm userId={u.user_id} name={detail.trainer.display_name} bio={detail.trainer.bio} specialty={detail.trainer.specialty} version={detail.trainer.version} active={detail.trainer.active} bioMax={TRAINER_BIO_MAX} specialtyMax={TRAINER_SPECIALTY_MAX} />
          : <><p>{detail.trainer.display_name}{detail.trainer.specialty && <> — {detail.trainer.specialty}</>}{!detail.trainer.active && ' (غير فعّال)'}</p>{detail.trainer.bio && <p className="hint">{detail.trainer.bio}</p>}</>}</>}
        {!detail.trainer && canRoles && <p className="hint">عند منح دور «مدرب» يُنشأ ملف المدرب تلقائيًا ويظهر هنا للتعديل.</p>}
        {canRoles && <><h3>الأدوار</h3><AccountControls userId={u.user_id} active={active} roles={grantable} hideStatus /></>}
      </section>
      {canManage && <UserControls userId={u.user_id} name={u.full_name ?? ''} email={u.email ?? ''} active={active} archived={archived} self={self} />}
    </div>
    <section className="panel"><h2>الدورات والحضور والشهادات</h2>
      {detail.enrollments.length ? <div className="user-table">{detail.enrollments.map((e) => <article key={e.enrollment_id}>
        <strong>{e.course_title}</strong><span>{makkahDate(e.starts_at)}</span><span>{ENROLLMENT[e.status] ?? e.status}</span>
        <span>{e.attendance_percent === null ? 'لا حضور مسجّل' : `الحضور ${e.attendance_percent.toLocaleString('ar-SA-u-nu-latn')}%`}</span>
        <span>{e.certificate_status === 'issued' ? 'شهادة صادرة' : e.certificate_status === 'revoked' ? 'شهادة ملغاة' : 'بلا شهادة'}</span></article>)}</div>
        : <p className="hint">لا توجد تسجيلات لهذا الحساب.</p>}</section>
  </>;
}
