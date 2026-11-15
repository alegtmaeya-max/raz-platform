import type { ActionResult } from './types';

type DatabaseError = { code?: string; hint?: string } | null;

const genericError = 'لم يُحفظ التغيير. قد تكون الصلاحية أو حالة الحساب تغيرت، أو يمنع الإجراء حماية آخر مدير. أعد التحقق وحدّث الصفحة.';

export function accountChangeFailure(error: DatabaseError): ActionResult {
  if (error?.code === '23514' && error.hint === 'RAZ_TRAINER_ROLE_ASSIGNED') {
    return { error: 'لا يمكن سحب دور المدرب ما دام مسندًا إلى دفعة منشورة أو مغلقة. عيّن مدربًا بديلًا عند الحاجة، ثم فك الإسناد قبل سحب الدور.' };
  }
  if (error?.code === '23514' && error.hint === 'RAZ_TRAINER_ACCOUNT_ASSIGNED') {
    return { error: 'لا يمكن إيقاف حساب المدرب ما دام مسندًا إلى دفعة منشورة أو مغلقة. عيّن مدربًا بديلًا عند الحاجة، ثم فك الإسناد قبل إيقاف الحساب.' };
  }
  if (error?.code === '42501') {
    return { error: 'انتهت صلاحية جلستك أو لا تملك صلاحية هذا الإجراء. سجّل الدخول مجددًا ثم أعد المحاولة.', mfa: true };
  }
  return { error: genericError };
}
