import type { ProductResult } from './types';

/** The reason a database refusal gives, in words a trainer can act on. */
export function editFailure(error?: { code?: string; message?: string } | null): ProductResult {
  const message = error?.message ?? '';
  if (error?.code === '40001') return { error: 'تغيّر هذا العنصر منذ فتحت الصفحة. حدّث الصفحة وراجع آخر نسخة قبل التعديل.' };
  if (error?.code === '42501') return { error: 'تعذر تأكيد الصلاحية. التعديل متاح للمدرب المسند إلى الدفعة ولمن يملك صلاحية إدارة التعلم.' };
  if (message.includes('Field locked after learner work')) return { error: 'هذا الحقل مقفل بعد أن بدأ المتدربون العمل على العنصر، حفاظًا على عدالة التقييم. يمكنك تعديل العنوان والتعليمات وتمديد المواعيد وزيادة عدد المحاولات.' };
  if (message.includes('Dates may only be extended')) return { error: 'بعد بدء عمل المتدربين يمكن تمديد المواعيد فقط: موعد نهاية لاحق، أو بداية أبكر، أو عدد محاولات أكبر.' };
  if (message.includes('Learner work exists')) return { error: 'لا يمكن حذف عنصر عمل عليه متدربون. أغلقه بدلًا من حذفه ليبقى السجل محفوظًا.' };
  if (error?.code === '22023' && message.includes('No changes')) return { error: 'لم تغيّر أي حقل. عدّل ما تريد ثم احفظ.' };
  if (error?.code === '22023' && /question|choice/i.test(message)) return { error: 'راجع الأسئلة: لكل سؤال نص وخياران على الأقل بلا تكرار وإجابة صحيحة واحدة.' };
  if (error?.code === '22023') return { error: 'العنصر غير متاح أو بياناته غير صالحة.' };
  if (error?.code === '23514') return { error: 'لا يسمح الوضع الحالي بهذا التعديل. راجع المواعيد والدرجات وحدّ التسليم.' };
  return { error: 'لم يُحفظ التعديل. تحقق من الحقول وحاول مجددًا.' };
}
