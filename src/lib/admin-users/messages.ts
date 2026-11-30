/** Arabic explanations for the fixed error tokens returned by the admin-users Edge Function. */
const MESSAGES: Record<string, string> = {
  db_42501: 'ليست لديك صلاحية هذا الإجراء على هذا الحساب. قد تكون جلستك انتهت؛ سجّل الدخول مجددًا ثم أعد المحاولة.',
  db_22023: 'راجع البيانات المدخلة: الاسم وعنوان البريد والأدوار المختارة.',
  db_23505: 'هذا البريد الإلكتروني مسجّل لحساب آخر.',
  db_23514: 'لا يمكن تنفيذ الإجراء على هذا الحساب: لا تعدّل حسابك من هنا، ولا تعطّل آخر مدير نظام.',
  db_PT429: 'محاولات كثيرة في وقت قصير. انتظر قليلًا ثم أعد المحاولة.',
  db_unavailable: 'تعذر الوصول إلى قاعدة البيانات. حاول مجددًا بعد قليل.',
  auth_failed: 'تعذر تنفيذ التغيير في خدمة الحسابات. إن كان الأمر كلمة مرور فالحساب مقفل حتى يختار صاحبه كلمة مرور جديدة؛ أعد المحاولة.',
  ban_failed: 'أُوقف الحساب وأُنهيت جلساته، لكن تعذر منع تسجيل دخول جديد في خدمة الحسابات. أعد المحاولة.',
  finish_failed: 'أُنشئ الحساب لكن تعذر استكمال الأدوار. افتح الحساب من القائمة وعيّن له كلمة مرور مؤقتة جديدة ثم امنحه الدور.',
  not_configured: 'خدمة إدارة الحسابات غير مفعّلة في هذه البيئة.',
  unauthorized: 'انتهت جلستك. سجّل الدخول مجددًا ثم أعد المحاولة.',
  too_large: 'الطلب غير صالح.', invalid_request: 'الطلب غير صالح. راجع البيانات المدخلة.',
};
const UNAVAILABLE = 'خدمة إدارة الحسابات غير متاحة في هذه البيئة بعد. تواصل مع المطوّر لنشرها.';

export function adminUsersFailure(status: number, token: unknown): string {
  if (typeof token === 'string' && Object.hasOwn(MESSAGES, token)) return MESSAGES[token];
  // 404 means the function is not deployed to this environment (see docs/USERS-ROLES).
  return status === 404 ? UNAVAILABLE : 'تعذر تنفيذ الإجراء. حاول مجددًا.';
}
