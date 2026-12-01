import Link from 'next/link';
import { requireStaff } from '@/lib/access/server';
import { ROLE_LABELS, hasPermission, isStaffRole } from '@/lib/access/types';
import { trainingAuditDetails } from '@/lib/access/audit-presentation';
export const metadata = { title: 'سجل الإجراءات' };
type AuditEvent = { id: string; actor_id: string | null; action: string; target_user_id: string | null; reason: string; created_at: string; details: Record<string, unknown> };
const actionNames: Record<string, string> = {
  'roles.grant': 'منح دور', 'roles.revoke': 'سحب دور', 'users.create': 'إنشاء حساب', 'users.password_set': 'تعيين كلمة مرور مؤقتة', 'users.email_change': 'تعديل بريد حساب', 'users.name_change': 'تعديل اسم حساب', 'users.export': 'تصدير قائمة المتدربين', 'account.password_changed': 'تغيير كلمة المرور المؤقتة', 'roles.create': 'إنشاء دور', 'roles.update': 'تعديل دور', 'accounts.disable': 'إيقاف حساب', 'accounts.enable': 'تفعيل حساب', 'trainer.profile_update': 'تعديل ملف مدرب',
  'sessions.revoke_all': 'سحب جلسات', 'sessions.revoke_current': 'تسجيل خروج', 'roles.bootstrap': 'تهيئة المدير الأول', 'audit.read': 'مراجعة سجل الإجراءات',
  ...Object.fromEntries(Object.entries({ category: 'تصنيف', trainer: 'ملف مدرب', course: 'دورة', offering: 'دفعة', session: 'جلسة' }).flatMap(([entity, label]) => [[`training.${entity}.create`, `إنشاء ${label}`], [`training.${entity}.update`, `تعديل ${label}`]])),
  'training.course.transition': 'تغيير حالة دورة', 'training.offering.transition': 'تغيير حالة دفعة',
  'training.trainer.assign': 'تعيين مدرب', 'training.trainer.unassign': 'إزالة تعيين مدرب',
  'certificate.issued': 'إصدار شهادة', 'certificate.revoked': 'إلغاء شهادة',
};
function displayAction(event: AuditEvent) {
  if (event.action === 'training.trainer.assign' && event.details.enabled === false) return 'إزالة تعيين مدرب';
  return actionNames[event.action] ?? event.action;
}
function displayReason(event: AuditEvent) {
  if (event.action === 'audit.read' && event.reason === 'Administrator viewed audit log') return 'راجع مدير النظام سجل الإجراءات';
  if (event.action === 'sessions.revoke_current' && event.reason === 'User sign out') return 'سجّل صاحب الحساب الخروج';
  return event.reason;
}
export default async function AuditPage() {
  const { db, context } = await requireStaff('audit.view');
  const { data, error } = await db.rpc('admin_list_audit');
  if (error?.code === 'PT429') return <><div className="page-heading"><span className="eyebrow">متابعة العمليات</span><h1>سجل الإجراءات</h1></div>
    <section className="notice" role="status"><p>تكررت طلبات عرض السجل خلال وقت قصير. انتظر دقيقة ثم أعد المحاولة. تبقى بقية مهام الإدارة متاحة.</p>
      <Link href="/admin/audit" prefetch={false}>إعادة تحميل السجل</Link></section></>;
  if (error) throw new Error('Audit could not be loaded');
  const events = (data ?? []) as AuditEvent[];
  return <><div className="page-heading"><span className="eyebrow">متابعة العمليات</span><h1>سجل الإجراءات</h1><p>آخر الإجراءات المسجلة على الحسابات والصلاحيات والتدريب. لا يمكن تعديل السجل من هذه المساحة.</p></div>
    {events.length ? <div className="workspace-table-wrap" role="region" aria-label="جدول سجل الإجراءات" tabIndex={0}><table className="workspace-table"><caption>أحدث ١٠٠ إجراء</caption><thead><tr><th scope="col">الإجراء</th><th scope="col">المنفذ والحساب</th><th scope="col">السبب</th><th scope="col">التوقيت — مكة</th></tr></thead><tbody>{events.map((event) => <tr key={event.id}>
      <td>{displayAction(event)}{typeof event.details.role === 'string' && <p className="hint">{isStaffRole(event.details.role) ? ROLE_LABELS[event.details.role] : typeof event.details.label === 'string' ? event.details.label : 'دور مخصص'}</p>}{typeof event.details.count === 'number' && <p className="hint">الجلسات المسحوبة: {event.details.count}</p>}
        {trainingAuditDetails(event.action, event.details, hasPermission(context, 'training.manage')).map((detail) => <dl className="audit-change-details" key={detail.label}><dt>{detail.label}</dt><dd>{detail.href ? <Link href={detail.href} aria-label={`فتح ${detail.label}: ${detail.value}`}><bdi>{detail.value}</bdi></Link> : <bdi>{detail.value}</bdi>}</dd></dl>)}
      </td><td><p className="hint">المنفذ: <bdi>{event.actor_id ?? 'تهيئة موثقة'}</bdi></p><p className="hint">الحساب: <bdi>{event.target_user_id ?? '—'}</bdi></p></td><td>{displayReason(event)}</td><td><time dateTime={event.created_at}>{new Intl.DateTimeFormat('ar-SA', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Riyadh' }).format(new Date(event.created_at))}</time></td>
    </tr>)}</tbody></table></div> : <section className="empty"><h2>لا توجد إجراءات مسجلة</h2><p>تظهر هنا التغييرات التي يجريها المخولون على الحسابات والصلاحيات.</p></section>}
  </>;
}
