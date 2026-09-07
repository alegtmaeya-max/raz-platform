import { requireStaff } from '@/lib/access/server';
import { ROLE_LABELS, isStaffRole } from '@/lib/access/types';
export const metadata = { title: 'سجل الإجراءات' };
type AuditEvent = { id: string; actor_id: string | null; action: string; target_user_id: string | null; reason: string; created_at: string; details: Record<string, unknown> };
const actionNames: Record<string, string> = {
  'roles.grant': 'منح دور', 'roles.revoke': 'سحب دور', 'accounts.disable': 'إيقاف حساب', 'accounts.enable': 'تفعيل حساب',
  'sessions.revoke_all': 'سحب جلسات', 'sessions.revoke_current': 'تسجيل خروج', 'roles.bootstrap': 'تهيئة المدير الأول', 'audit.read': 'مراجعة سجل الإجراءات',
};
export default async function AuditPage() {
  const { db } = await requireStaff('system_admin');
  const { data, error } = await db.rpc('admin_list_audit');
  if (error) throw new Error('Audit could not be loaded');
  const events = (data ?? []) as AuditEvent[];
  return <><div className="page-heading"><span className="eyebrow">متابعة الصلاحيات</span><h1>سجل الإجراءات</h1><p>آخر الإجراءات المسجلة على الحسابات والصلاحيات. لا يمكن تعديل السجل من هذه المساحة.</p></div>
    {events.length ? <div className="workspace-table-wrap" role="region" aria-label="جدول سجل الإجراءات" tabIndex={0}><table className="workspace-table"><caption>أحدث ١٠٠ إجراء</caption><thead><tr><th scope="col">الإجراء</th><th scope="col">المنفذ والحساب</th><th scope="col">السبب</th><th scope="col">التوقيت — مكة</th></tr></thead><tbody>{events.map((event) => <tr key={event.id}>
      <td>{actionNames[event.action] ?? 'تغيير صلاحية أو حساب'}{typeof event.details.role === 'string' && isStaffRole(event.details.role) && <p className="hint">{ROLE_LABELS[event.details.role]}</p>}{typeof event.details.count === 'number' && <p className="hint">الجلسات المسحوبة: {event.details.count}</p>}</td><td><p className="hint">المنفذ: <bdi>{event.actor_id ?? 'تهيئة موثقة'}</bdi></p><p className="hint">الحساب: <bdi>{event.target_user_id ?? '—'}</bdi></p></td><td>{event.reason}</td><td>{new Intl.DateTimeFormat('ar-SA', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Riyadh' }).format(new Date(event.created_at))}</td>
    </tr>)}</tbody></table></div> : <section className="empty"><h2>لا توجد إجراءات مسجلة</h2><p>تظهر هنا التغييرات التي يجريها المخولون على الحسابات والصلاحيات.</p></section>}
  </>;
}
