'use server';
import { revalidatePath } from 'next/cache';
import { readAccess } from '@/lib/access/server';
import { staffAccessDecision } from '@/lib/access/types';
import { parseTrainingChange } from './validation';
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
  'Offering requires completion terms, location and future registration deadline': 'راجع متطلبات الإكمال وموقع التدريب الحضوري، وتأكد أن موعد إغلاق التسجيل لم يمضِ.',
  'Sessions must be within offering dates': 'يجب أن تقع جميع الجلسات داخل مواعيد بداية الدفعة ونهايتها.',
  'Offering sessions overlap': 'يوجد تداخل بين جلستين في هذه الدفعة. عدّل موعد إحداهما.',
  'Trainer has an overlapping assigned session': 'لدى أحد المدربين جلسة متعارضة في دفعة أخرى. عدّل الموعد أو إسناد المدرب.',
  'Capacity is below occupied seats': 'لا يمكن خفض السعة إلى أقل من عدد المقاعد المشغولة بالتسجيلات القائمة.',
  'Occupied offering terms require the future enrollment change workflow': 'لهذه الدفعة تسجيلات قائمة؛ لا يمكن تغيير سعرها أو مواعيدها أو مكانها أو شروط إكمالها حاليًا.',
  'Occupied offering schedule requires the future enrollment change workflow': 'لهذه الدفعة تسجيلات قائمة؛ يمكن تعديل عنوان الجلسة، ويظل جدولها وحالتها محفوظين.',
  'Archive published courses before disabling their category': 'أرشف الدورات المنشورة التابعة لهذا التصنيف أو انقلها إلى تصنيف آخر قبل تعطيله.',
  'Unassign trainer from published offerings before disabling profile': 'أزل إسناد المدرب من الدفعات المنشورة والمغلقة قبل تعطيل ملفه، مع توفير بديل عند الحاجة.',
  'Linked account requires active verified trainer role': 'اختر حسابًا مفعّلًا وبريده مؤكد وله دور المدرب، أو احفظ ملف العرض دون ربط حساب.',
};
function databaseMessage(code?: string, message?: string) {
  // Only fixed messages are translated. Never forward raw SQL/provider details.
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
  if (staffAccessDecision(access.context, 'training_admin') !== 'allow') return { error: 'تحتاج إلى دور إدارة التدريب والتحقق الإضافي لإجراء هذا التغيير.' };
  try {
    const rpc = kind === 'save' ? 'training_save' : kind === 'transition' ? 'training_transition' : kind === 'publish' ? 'training_publish_offering' : 'training_assign_trainer';
    const { data, error } = await access.db.rpc(rpc, input.params);
    if (error) return { error: databaseMessage(error.code, error.message) };
    if (!data || typeof data.id !== 'string' || !Number.isInteger(data.version)) return { error: 'تعذر تأكيد نتيجة الحفظ. حدّث الصفحة للتحقق من السجل.' };
    revalidatePath('/admin/training', 'layout'); revalidatePath('/admin/audit');
    revalidatePath('/courses', 'layout'); revalidatePath('/'); revalidatePath('/trainer', 'layout'); revalidatePath('/my-courses', 'layout');
    const message = kind === 'publish' ? 'تم نشر الدفعة بنجاح وأصبحت متاحة في صفحة الدورة.'
      : kind === 'transition' && input.params.new_status === 'published' ? 'تم نشر صفحة الدورة بنجاح.' : 'تم حفظ التغيير وتسجيل الإجراء.';
    return { message, id: data.id, version: data.version };
  } catch { return { error: 'تعذر تأكيد الحفظ. حدّث الصفحة قبل تكرار الإجراء.' }; }
}
export async function saveTraining(_previous: TrainingActionResult, form: FormData): Promise<TrainingActionResult> { return changeTraining(form, 'save'); }
export async function transitionTraining(_previous: TrainingActionResult, form: FormData): Promise<TrainingActionResult> { return changeTraining(form, 'transition'); }
export async function assignTrainer(_previous: TrainingActionResult, form: FormData): Promise<TrainingActionResult> { return changeTraining(form, 'assign'); }
export async function publishTrainingOffering(_previous: TrainingActionResult, form: FormData): Promise<TrainingActionResult> { return changeTraining(form, 'publish'); }
