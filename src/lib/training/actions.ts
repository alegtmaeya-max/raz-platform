'use server';
import { revalidatePath } from 'next/cache';
import { revalidateCatalog } from '@/lib/catalog-revalidate';
import { readAccess } from '@/lib/access/server';
import { hasPermission, staffAccessDecision } from '@/lib/access/types';
import { parseTrainingChange } from './validation';
import { formatIsoArabic } from './schedule-rules';
import type { TrainingActionResult } from './types';

const validationMessages: Record<string, string> = {
  'Archived course must be restored before editing': 'استعد الدورة كمسودة قبل تعديل محتواها.',
  'Archived course cannot receive new offerings': 'استعد الدورة كمسودة قبل إضافة دفعة جديدة.',
  'Archive course offerings before archiving course': 'أرشف جميع دفعات الدورة أولًا قبل أرشفة الدورة.',
  'Archived parent course must be restored before restoring offering': 'استعد الدورة كمسودة أولًا قبل استعادة الدفعة.',
  'Archived offering must be restored before editing': 'استعد الدفعة كمسودة قبل تعديل موعدها أو إعداداتها.',
  'Occupied archived offering cannot be reopened as draft': 'لهذه الدفعة تسجيلات محفوظة؛ لا يمكن استعادتها كمسودة. أنشئ دفعة جديدة مع الاحتفاظ بالسجل التاريخي.',
  'Archived course cannot be published through an offering': 'أعد الدورة المؤرشفة إلى المسودة أولًا، ثم راجع جاهزية الدفعة للنشر.',
  'Course requires active category, audience and outcomes': 'أكمل الفئة المستهدفة ومخرج تعلّم واحدًا على الأقل، واختر تصنيفًا مفعّلًا قبل نشر الدورة.',
  'Offering requires published course': 'انشر الدورة أولًا، ثم انشر الدفعة التابعة لها.',
  'Offering requires an active assigned trainer': 'أسند مدربًا مفعّلًا إلى هذه الدفعة قبل النشر. لا يمكن إزالة آخر مدرب من دفعة منشورة.',
  'Offering requires an active session': 'أضف جلسة قائمة قبل النشر. يجب أن تحتفظ الدفعة المنشورة بجلسة واحدة على الأقل.',
  'Online offering requires a meeting link': 'أضف رابط اجتماع للدفعة (أو رابطًا لكل جلسة قائمة) قبل نشرها.',
  'Only an online offering has a meeting link': 'رابط الاجتماع للدفعات عن بُعد فقط. غيّر طريقة التدريب أو أزل الرابط.',
  'Meeting link not allowed': 'رابط الاجتماع غير مقبول. استخدم رابط https من Zoom أو Microsoft Teams أو Google Meet.',
  'Offering requires location and future registration deadline': 'راجع موقع التدريب الحضوري، وتأكد أن موعد إغلاق التسجيل لم يمضِ.',
  'Registration close must be in the future': 'موعد إغلاق التسجيل مضى. اختر وقتًا قادمًا، أو فعّل «إغلاق التسجيل عند بداية الدفعة» بعد تعديل بداية الدفعة إلى وقت قادم.',
  'Sessions must be within offering dates': 'توجد جلسة خارج مواعيد الدفعة الجديدة. اختر «انقل الجلسات بنفس الفارق» أو عدّل موعد الجلسة أولًا.',
  'Trainer cannot enroll in own offering': 'أنت مدرب هذه الدفعة ولا يمكنك التسجيل فيها كمتدرب.',
  'Enrolled learner cannot be assigned as trainer': 'هذا الحساب متدرب مسجل في هذه الدفعة؛ لا يمكن إسناده مدربًا لها.',
  'Editable offering required': 'الدفعة مؤرشفة. استعدها كمسودة قبل تعديل مواعيدها.',
  'Offering sessions overlap': 'يوجد تداخل بين جلستين في هذه الدفعة. عدّل موعد إحداهما.',
  'Trainer has an overlapping assigned session': 'لدى أحد المدربين جلسة متعارضة في دفعة أخرى. عدّل الموعد أو إسناد المدرب.',
  'Capacity is below occupied seats': 'لا يمكن خفض السعة إلى أقل من عدد المقاعد المشغولة بالتسجيلات القائمة.',
  'Occupied offering terms require the future enrollment change workflow': 'المواعيد مقفلة لأن في الدفعة متدربين مسجلين؛ لا يمكن تغيير سعرها أو مواعيدها أو مكانها أو شروط إكمالها حاليًا.',
  'Occupied offering schedule requires the future enrollment change workflow': 'لهذه الدفعة تسجيلات قائمة؛ يمكن تعديل عنوان الجلسة، ويظل جدولها وحالتها محفوظين.',
  'Archive published courses before disabling their category': 'أرشف الدورات المنشورة التابعة لهذا التصنيف أو انقلها إلى تصنيف آخر قبل تعطيله.',
  'Unassign trainer from published offerings before disabling profile': 'أزل إسناد المدرب من الدفعات المنشورة والمغلقة قبل تعطيل ملفه، مع توفير بديل عند الحاجة.',
  'Linked account requires active verified trainer role': 'اختر حسابًا مفعّلًا وبريده مؤكد وله دور المدرب، أو احفظ ملف العرض دون ربط حساب.',
};
/** The session a schedule error is about: title and time come from the database detail and are rendered here, never forwarded raw. */
function sessionDetail(detail?: string) {
  try {
    const parsed = JSON.parse(detail ?? '') as { title?: unknown; starts_at?: unknown; ends_at?: unknown };
    if (typeof parsed.title !== 'string' || typeof parsed.starts_at !== 'string' || typeof parsed.ends_at !== 'string') return null;
    const when = `${formatIsoArabic(parsed.starts_at)} – ${formatIsoArabic(parsed.ends_at)}`;
    return `الجلسة «${parsed.title.slice(0, 180)}» (${when})`;
  } catch { return null; }
}
function databaseMessage(code?: string, message?: string, detail?: string) {
  // Only fixed messages are translated. Never forward raw SQL/provider details.
  if (message === 'Sessions must be within offering dates') {
    const session = sessionDetail(detail);
    if (session) return `${session} تقع خارج مواعيد الدفعة الجديدة. اختر «انقل الجلسات بنفس الفارق»، أو عدّل موعد الجلسة أولًا.`;
  }
  if (message && validationMessages[message]) return validationMessages[message];
  if (code === '40001') return 'تغيّر السجل بعد فتح هذه الصفحة. حدّث الصفحة وراجع آخر نسخة قبل إعادة الحفظ.';
  if (code === '23505') return 'هذا الرابط المختصر أو السجل مستخدم بالفعل. اختر قيمة أخرى.';
  if (code === '42501') return 'لم يعد هذا الإجراء متاحًا لصلاحيات حسابك. أعد التحقق من الدخول والدور.';
  if (['22023', '23514', '23503', '22P02', '22007', '22008', '22003'].includes(code ?? '')) return 'لم يُحفظ التغيير. راجع اكتمال الحقول والمواعيد والسعة وتعيينات المدربين. لا يمكن تغيير سعر أو مواعيد أو شروط دفعة لها تسجيلات قائمة، أو نشر جدول متعارض.';
  return 'تعذر تأكيد الحفظ. حدّث الصفحة للتحقق من حالة السجل قبل تكرار الإجراء.';
}
async function changeTraining(form: FormData, kind: 'save' | 'transition' | 'assign' | 'publish'): Promise<TrainingActionResult> {
  const input = parseTrainingChange(form, kind);
  if (input.error || !input.params) return { error: input.error ?? 'راجع البيانات المدخلة.' };
  const access = await readAccess();
  if (access.kind !== 'session') return { error: 'تعذر التحقق من الجلسة. أعد تسجيل الدخول ثم حاول مجددًا.' };
  if (staffAccessDecision(access.context, 'training.manage') !== 'allow') return { error: 'تحتاج إلى دور إدارة التدريب لإجراء هذا التغيير.' };
  try {
    const rpc = kind === 'save' ? 'training_save' : kind === 'transition' ? 'training_transition' : kind === 'publish' ? 'training_publish_offering' : 'training_assign_trainer';
    // Moving an offering's start with «انقل الجلسات»: one RPC saves the offering and moves its sessions in one transaction; a failure changes nothing.
    const shifted = kind === 'save' && input.shiftParams;
    // A new offering goes through one function that saves it, its meeting link and its trainer together.
    const creating = kind === 'save' ? input.createParams : undefined;
    if (creating?.target_trainer && !hasPermission(access.context, 'trainers.assign')) return { error: 'اختيار المدرب يحتاج صلاحية إسناد المدربين. اترك الحقل فارغًا واحفظ الدفعة.' };
    const { data, error } = creating ? await access.db.rpc('training_create_offering', creating)
      : shifted ? await access.db.rpc('training_save_offering', input.shiftParams) : await access.db.rpc(rpc, input.params);
    if (error) return { error: databaseMessage(error.code, error.message, error.details) };
    // Editing an offering: its saved link is updated right after the offering itself.
    if (kind === 'save' && typeof input.meetingLink === 'string' && data && typeof data.id === 'string') {
      const saved = await access.db.rpc('offering_meeting_save', { target_offering: data.id, link: input.meetingLink });
      if (saved.error) { revalidatePath('/admin/training', 'layout'); return { error: `حُفظت الدفعة لكن تعذر حفظ رابط الاجتماع. ${databaseMessage(saved.error.code, saved.error.message)}` }; }
    }
    if (!data || typeof data.id !== 'string' || !Number.isInteger(data.version)) return { error: 'تعذر تأكيد نتيجة الحفظ. حدّث الصفحة للتحقق من السجل.' };
    revalidatePath('/admin/training', 'layout'); revalidatePath('/admin/audit');
    revalidatePath('/courses', 'layout'); revalidatePath('/'); revalidatePath('/trainer', 'layout'); revalidatePath('/my-courses', 'layout');
    revalidateCatalog();
    const message = kind === 'publish' ? 'تم نشر الدفعة بنجاح وأصبحت متاحة في صفحة الدورة.'
      : kind === 'transition' && input.params.new_status === 'published' ? 'تم نشر صفحة الدورة بنجاح.' : 'تم حفظ التغيير وتسجيل الإجراء.';
    return { message, id: data.id, version: data.version };
  } catch { return { error: 'تعذر تأكيد الحفظ. حدّث الصفحة قبل تكرار الإجراء.' }; }
}
export async function saveTraining(_previous: TrainingActionResult, form: FormData): Promise<TrainingActionResult> { return changeTraining(form, 'save'); }
export async function transitionTraining(_previous: TrainingActionResult, form: FormData): Promise<TrainingActionResult> { return changeTraining(form, 'transition'); }
export async function assignTrainer(_previous: TrainingActionResult, form: FormData): Promise<TrainingActionResult> { return changeTraining(form, 'assign'); }
export async function publishTrainingOffering(_previous: TrainingActionResult, form: FormData): Promise<TrainingActionResult> { return changeTraining(form, 'publish'); }
