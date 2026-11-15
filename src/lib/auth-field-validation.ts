// Local input checks improve feedback; authorization and verification remain server-owned.
export function securityReasonError(value: string): string | null {
  const length = value.trim().length;
  if (!length) return 'اكتب سبب الإجراء.';
  if (length < 8) return `أكمل السبب إلى 8 أحرف على الأقل؛ يتبقى ${8 - length}.`;
  if (length > 500) return 'اختصر السبب إلى 500 حرف كحد أقصى.';
  return null;
}

export function normalizeVerificationCode(value: string): string {
  return value
    .replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)))
    .replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)))
    .replace(/\s/g, '');
}

export function verificationCodeError(value: string, mode: 'totp' | 'sms'): string | null {
  const normalized = normalizeVerificationCode(value);
  if (!normalized) return 'أدخل رمز التحقق.';
  if (!/^\d+$/.test(normalized)) return 'رمز التحقق يقبل الأرقام فقط.';
  if (mode === 'totp' && normalized.length !== 6) return 'أدخل 6 أرقام من تطبيق التحقق.';
  if (mode === 'sms' && (normalized.length < 6 || normalized.length > 10)) return 'أدخل الرمز كاملًا كما وصلك في الرسالة؛ من 6 إلى 10 أرقام.';
  return null;
}

export function staffEmailError(value: string, emptyMessage = 'أدخل البريد الإلكتروني للعمل.'): string | null {
  const email = value.trim();
  if (!email) return emptyMessage;
  // Match the syntax accepted by an HTML email field; do not invent domain restrictions.
  if (email.length > 254 || !/^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?)*$/.test(email)) {
    return 'اكتب بريدًا إلكترونيًا صحيحًا، مثل name@example.com.';
  }
  return null;
}
