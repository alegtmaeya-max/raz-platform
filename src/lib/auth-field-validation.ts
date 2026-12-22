// Local input checks improve feedback; authorization and verification remain server-owned.
export function normalizeVerificationCode(value: string): string {
  return value
    .replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)))
    .replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)))
    .replace(/\s/g, '');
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
