// Pure rules shared by the profile page (instant messages) and the server actions. The database applies the same rules again.
export const NAME_MIN = 3;
export const NAME_MAX = 100;
export const TRAINER_NAME_MIN = 2;
export const TRAINER_NAME_MAX = 160;
export const TRAINER_SPECIALTY_MAX = 300;
export const TRAINER_BIO_MAX = 4000;
export const REASON_MIN = 3;
export const REASON_MAX = 500;

const ARABIC_INDIC = '٠١٢٣٤٥٦٧٨٩';
export const squash = (value: string) => value.replace(/\s+/g, ' ').trim();

/** 05XXXXXXXX, 5XXXXXXXX and +9665XXXXXXXX (spaces, dashes and Arabic-Indic digits tolerated) become +9665XXXXXXXX; empty means no phone. */
export function normalizeSaudiPhone(input: string): { value: string | null } | { error: string } {
  if (!input.trim()) return { value: null };
  const cleaned = [...input].map((char) => { const at = ARABIC_INDIC.indexOf(char); return at >= 0 ? String(at) : char; }).join('').replace(/[\s\-().]/g, '');
  if (/^05\d{8}$/.test(cleaned)) return { value: `+966${cleaned.slice(1)}` };
  if (/^5\d{8}$/.test(cleaned)) return { value: `+966${cleaned}` };
  if (/^\+9665\d{8}$/.test(cleaned)) return { value: cleaned };
  return { error: 'رقم الجوال غير صحيح. اكتبه هكذا: 05XXXXXXXX' };
}

export function validateName(input: string): { value: string } | { error: string } {
  const value = squash(input);
  if (value.length < NAME_MIN) return { error: 'الاسم قصير. اكتب ثلاثة أحرف على الأقل.' };
  if (value.length > NAME_MAX) return { error: `الاسم طويل. الحد الأقصى ${NAME_MAX} حرفًا.` };
  return { value };
}

export function parseProfileForm(form: FormData): { value: { name: string; phone: string | null } } | { error: string } {
  const rawName = form.get('name'), rawPhone = form.get('phone');
  if (typeof rawName !== 'string' || (rawPhone !== null && typeof rawPhone !== 'string')) return { error: 'تعذر قراءة النموذج. أعد المحاولة.' };
  const name = validateName(rawName);
  if ('error' in name) return name;
  const phone = normalizeSaudiPhone(rawPhone ?? '');
  if ('error' in phone) return phone;
  return { value: { name: name.value, phone: phone.value } };
}

export function parseTrainerForm(form: FormData): { value: { name: string; specialty: string; bio: string } } | { error: string } {
  const name = form.get('display_name'), specialty = form.get('specialty'), bio = form.get('bio');
  if (typeof name !== 'string' || typeof specialty !== 'string' || typeof bio !== 'string') return { error: 'تعذر قراءة النموذج. أعد المحاولة.' };
  const cleanName = squash(name), cleanSpecialty = specialty.trim(), cleanBio = bio.trim();
  if (cleanName.length < TRAINER_NAME_MIN) return { error: 'الاسم المعروض قصير. اكتب حرفين على الأقل.' };
  if (cleanName.length > TRAINER_NAME_MAX) return { error: `الاسم المعروض طويل. الحد الأقصى ${TRAINER_NAME_MAX} حرفًا.` };
  if (cleanSpecialty.length > TRAINER_SPECIALTY_MAX) return { error: `التخصص طويل. الحد الأقصى ${TRAINER_SPECIALTY_MAX} حرفًا.` };
  if (cleanBio.length > TRAINER_BIO_MAX) return { error: `النبذة طويلة. الحد الأقصى ${TRAINER_BIO_MAX} حرفًا.` };
  return { value: { name: cleanName, specialty: cleanSpecialty, bio: cleanBio } };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function parseReviewForm(form: FormData): { value: { id: string; approve: boolean; reason: string | null } } | { error: string } {
  const id = form.get('revision_id'), decision = form.get('decision'), reason = form.get('reason');
  if (typeof id !== 'string' || !UUID_RE.test(id) || (decision !== 'approve' && decision !== 'return')) return { error: 'تعذر قراءة النموذج. أعد المحاولة.' };
  if (decision === 'approve') return { value: { id, approve: true, reason: null } };
  const clean = typeof reason === 'string' ? reason.trim() : '';
  // The note to the trainer is optional; when written it must be 3-500 characters.
  if (clean && (clean.length < REASON_MIN || clean.length > REASON_MAX)) return { error: `الملاحظة اختيارية، وإن كتبتها فمن ${REASON_MIN} إلى ${REASON_MAX} حرفًا.` };
  return { value: { id, approve: false, reason: clean || null } };
}

/** Arabic text for the database refusals this feature can produce. */
export function profileErrorMessage(error: { code?: string; message?: string } | null): string {
  const code = error?.code ?? '', message = error?.message ?? '';
  if (/Invalid phone/.test(message)) return 'رقم الجوال غير صحيح. اكتبه هكذا: 05XXXXXXXX';
  if (/Invalid name/.test(message)) return 'الاسم يجب أن يكون من 3 إلى 100 حرف.';
  if (/Invalid trainer profile/.test(message)) return 'تحقق من الاسم المعروض والتخصص والنبذة، فبعضها أطول من المسموح.';
  if (/No changes to submit/.test(message)) return 'لم تغيّر شيئًا في ملفك المعروض. عدّل الاسم أو التخصص أو النبذة ثم أرسله.';
  if (/Trainer access denied/.test(message)) return 'إرسال ملف المدرب يحتاج دخولًا موثّقًا من صفحة دخول لوحة التحكم. سجّل الدخول من هناك ثم أعد المحاولة.';
  if (/Trainer profile unavailable/.test(message)) return 'ملف المدرب غير فعّال. تواصل مع إدارة التدريب.';
  if (/Revision already decided/.test(message)) return 'سبق أن قرّر مسؤول آخر في هذا الطلب. أعد تحميل الصفحة.';
  if (/Revision unavailable/.test(message)) return 'لم يعد هذا الطلب متاحًا. أعد تحميل الصفحة.';
  if (/Reason must (contain|not exceed)/.test(message)) return `الملاحظة اختيارية، وإن كتبتها فمن ${REASON_MIN} إلى ${REASON_MAX} حرفًا.`;
  if (code === 'PT429' || /temporarily limited/.test(message)) return 'حفظت تعديلات كثيرة خلال وقت قصير. انتظر قليلًا ثم حاول مجددًا.';
  if (code === '42501' || /Account unavailable/.test(message)) return 'تعذر حفظ التعديل لهذا الحساب. أعد تسجيل الدخول ثم حاول مجددًا.';
  return 'تعذر حفظ التعديل الآن. حاول مجددًا بعد قليل.';
}
