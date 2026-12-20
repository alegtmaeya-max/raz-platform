// The plan returned by every x_delete_preview function (package 11ج-1), turned into the sentences of the confirmation dialog.
// The database decides what happens; this file only words it. Keys are stable tokens, so an unknown key is shown generically
// instead of being hidden.
import { count, type NOUNS } from '@/lib/format/plural';

export const REMOVAL_ENTITIES = ['category', 'course', 'offering', 'session', 'assignment', 'assessment', 'feedback', 'user'] as const;
export type RemovalEntity = typeof REMOVAL_ENTITIES[number];
export type PlanItem = { key: string; count: number };
export type PlanAction = 'delete' | 'archive' | 'close' | 'refuse';
export type RemovalPlan = {
  entity: string; id: string; version: number; action: PlanAction;
  blockers: PlanItem[]; refusals: PlanItem[]; will_remove: PlanItem[]; will_archive: PlanItem[];
};

const isItems = (v: unknown): v is PlanItem[] => Array.isArray(v) && v.every((x) => x && typeof x === 'object' && typeof (x as PlanItem).key === 'string' && Number.isSafeInteger((x as PlanItem).count));
export function parsePlan(value: unknown): RemovalPlan | null {
  const v = value as Partial<RemovalPlan> | null;
  if (!v || typeof v !== 'object' || typeof v.id !== 'string' || !Number.isSafeInteger(v.version)) return null;
  if (!['delete', 'archive', 'close', 'refuse'].includes(String(v.action))) return null;
  if (![v.blockers, v.refusals, v.will_remove, v.will_archive].every(isItems)) return null;
  return v as RemovalPlan;
}

type Noun = keyof typeof NOUNS;
const nounOf: Record<string, Noun> = { courses: 'course', offerings: 'offering', enrollments: 'enrollment', sessions: 'session', offerings_not_deletable: 'offering' };
/** «3 دورات» for the kinds that have an Arabic count form, a plain phrase for the rest. */
const PHRASES: Record<string, (n: number) => string> = {
  // what keeps a record from being deleted
  courses: (n) => `مرتبط بـ${count(n, 'course')}`,
  attendance: (n) => `${n.toLocaleString('ar-SA-u-nu-latn')} سجل حضور`,
  deliveries: (n) => `${n.toLocaleString('ar-SA-u-nu-latn')} سجل تنفيذ جلسات`,
  enrollments: (n) => `${count(n, 'enrollment')}`,
  live_status: () => 'منشورة حاليًا (تُؤرشف أولًا)',
  materials: (n) => `${n.toLocaleString('ar-SA-u-nu-latn')} مادة تدريبية`,
  files: (n) => `${n.toLocaleString('ar-SA-u-nu-latn')} ملف`,
  certificate_settings: () => 'إعدادات شهادة محفوظة',
  offerings_not_deletable: (n) => `${count(n, 'offering')} مرتبطة ببيانات`,
  course_published: () => 'الدورة منشورة',
  submissions: (n) => `${n.toLocaleString('ar-SA-u-nu-latn')} تسليم`,
  drafts: (n) => `${n.toLocaleString('ar-SA-u-nu-latn')} مسودة تسليم`,
  responses: (n) => `${n.toLocaleString('ar-SA-u-nu-latn')} رد`,
  attempts: (n) => `${n.toLocaleString('ar-SA-u-nu-latn')} محاولة`,
  // why nothing may happen at all
  published_courses: (n) => `${count(n, 'course')} منشورة في هذا التصنيف`,
  already_archived: () => 'مؤرشف بالفعل',
  already_closed: () => 'مغلق بالفعل',
  already_cancelled: () => 'معطّلة بالفعل',
  occupied_offering: () => 'الدفعة فيها تسجيلات، وجدولها مقفل',
  offering_archived: () => 'الدفعة مؤرشفة؛ استعدها أولًا',
  last_session: () => 'آخر جلسة في دفعة منشورة',
  running_with_learners: (n) => `${count(n, 'offering')} جارية فيها متدربون`,
  self: () => 'حسابك أنت',
  // what goes with a deleted record
  meeting_links: (n) => `${n.toLocaleString('ar-SA-u-nu-latn')} رابط لقاء`,
  sessions: (n) => `${count(n, 'session')}`,
  trainer_assignments: (n) => `${n.toLocaleString('ar-SA-u-nu-latn')} إسناد مدرب`,
  trainer_grants: (n) => `${n.toLocaleString('ar-SA-u-nu-latn')} صلاحية مدرب`,
  terms_versions: (n) => `${n.toLocaleString('ar-SA-u-nu-latn')} نسخة شروط`,
  assignments: (n) => `${n.toLocaleString('ar-SA-u-nu-latn')} واجب`,
  assessments: (n) => `${n.toLocaleString('ar-SA-u-nu-latn')} اختبار`,
  feedback_forms: (n) => `${n.toLocaleString('ar-SA-u-nu-latn')} استبيان`,
  offerings: (n) => `${count(n, 'offering')}`,
  course: () => 'الدورة نفسها',
  legal_acceptances: () => 'سجل موافقته على الشروط عند التسجيل',
  notifications: (n) => `${n.toLocaleString('ar-SA-u-nu-latn')} إشعار`,
  revoked_sessions: () => 'سجلات الجلسات المنتهية',
};
/** Account blockers are table.column names found automatically; the common tables get a plain name. */
const ACCOUNT_TABLES: Record<string, string> = {
  'public.enrollments': 'تسجيلات', 'private.certificates': 'شهادات', 'private.audit_events': 'إجراءات في سجل الإجراءات', 'private.support_tickets': 'رسائل دعم',
  'private.support_messages': 'ردود دعم', 'private.learning_submissions': 'تسليمات', 'private.learning_attempts': 'محاولات اختبار', 'private.learning_attendance': 'سجلات حضور',
  'private.training_trainers': 'ملف مدرب', 'private.staff_role_grants': 'أدوار ممنوحة',
};
export function itemLabel(item: PlanItem): string {
  const phrase = PHRASES[item.key];
  if (phrase) return phrase(item.count);
  const table = item.key.split('.').slice(0, 2).join('.');
  if (ACCOUNT_TABLES[table]) return `${item.count.toLocaleString('ar-SA-u-nu-latn')} من ${ACCOUNT_TABLES[table]}`;
  return `${item.count.toLocaleString('ar-SA-u-nu-latn')} سجل مرتبط`;
}
// Account blockers collapse to the three biggest groups so the dialog stays short.
function labels(items: PlanItem[], max = 4): string[] {
  const out = items.slice(0, max).map(itemLabel);
  return items.length > max ? [...out, `و${(items.length - max).toLocaleString('ar-SA-u-nu-latn')} أنواع أخرى`] : out;
}

const NAME: Record<string, string> = { category: 'التصنيف', course: 'الدورة', offering: 'الدفعة', session: 'الجلسة', assignment: 'الواجب', assessment: 'الاختبار', feedback: 'الاستبيان', user: 'الحساب' };
export type Dialog = {
  title: string; lead: string; because: string[]; effects: string[];
  /** null when nothing can be done: the dialog shows only the explanation and a close button. */
  confirm: { label: string; variant: 'danger' | 'secondary' } | null;
};

export function describePlan(plan: RemovalPlan): Dialog {
  const name = NAME[plan.entity] ?? 'العنصر';
  const because = labels(plan.blockers);
  const base = { because, effects: [] as string[] };
  if (plan.action === 'refuse') {
    return { title: `لا يمكن تنفيذ الإجراء على ${name}`, lead: refusalLead(plan), because: labels(plan.refusals, 5), effects: [], confirm: null };
  }
  if (plan.action === 'delete') {
    const removed = labels(plan.will_remove, 8);
    return { title: `حذف ${name}`, lead: `${name} غير مرتبط ببيانات، فسيُحذف نهائيًا ولا يمكن التراجع.`, because: [], effects: removed.length ? [`يُحذف معه: ${removed.join('، ')}.`] : [], confirm: { label: 'حذف نهائي', variant: 'danger' } };
  }
  if (plan.action === 'close') {
    return { title: `إغلاق ${name}`, lead: `${name} عليه عمل متدربين، فلا يُحذف. سيُغلق: لا يقبل تسليمات جديدة، وتبقى النتائج وما سلّمه المتدربون.`, ...base, effects: [], confirm: { label: 'إغلاق', variant: 'secondary' } };
  }
  const archived = labels(plan.will_archive);
  const lead = plan.entity === 'user'
    ? 'للحساب سجلات، فلن يُحذف. سيُؤرشف: يُوقف دخوله ويختفي من القوائم، ويبقى اسمه في السجلات والشهادات، ويمكنك استعادته.'
    : `${name} مرتبط ببيانات، فلن يُحذف. سيُؤرشف: يُخفى ويُعطَّل ويمكنك استعادته، وتبقى سجلاته كما هي.`;
  return { title: `أرشفة ${name}`, lead, because, effects: archived.length ? [`ستُؤرشف: ${archived.join('، ')}.`] : [], confirm: { label: 'أرشفة', variant: 'secondary' } };
}

function refusalLead(plan: RemovalPlan): string {
  const keys = plan.refusals.map((r) => r.key);
  if (keys.includes('running_with_learners')) return 'في الدورة دفعات جارية فيها متدربون، ولا تُؤرشف دفعة جارية بمتدربيها.';
  if (keys.includes('self')) return 'لا يمكنك حذف حسابك أو أرشفته من هنا.';
  if (keys.includes('already_archived') || keys.includes('already_closed') || keys.includes('already_cancelled')) return 'لا شيء يُنفَّذ هنا: العنصر مرتبط ببيانات وحالته الحالية هي أقصى ما يُسمح به. استعده أولًا إن أردت تغييره.';
  return 'لا يُسمح بالإجراء في الحالة الحالية للعنصر، للأسباب التالية:';
}
