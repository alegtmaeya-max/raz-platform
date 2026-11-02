export type AccountChangeKind = 'role' | 'status' | 'sessions';

export function accountRoleSelectionComplete(role: string, roleAction: string) {
  return Boolean(role) && (roleAction === 'true' || roleAction === 'false');
}

export function accountChangeConfirmation(kind: AccountChangeKind, active: boolean, roleAction = '', roleLabel = ''): string | null {
  if (kind === 'role' && roleAction === 'true' && roleLabel) {
    return `سيُمنح دور «${roleLabel}» لهذا الحساب، وسيحصل صاحبه على الصلاحيات المرتبطة به فورًا. هل تريد المتابعة؟`;
  }
  if (kind === 'role' && roleAction === 'false') {
    return `سيُسحب دور «${roleLabel || 'الدور المحدد'}» من الحساب، وقد يفقد صاحبه الوصول إلى الوظائف المرتبطة به. هل تريد المتابعة؟`;
  }
  if (kind === 'status' && active) {
    return 'سيُوقف الحساب وتُرفض صلاحياته حتى إعادة تفعيله. هل تريد المتابعة؟';
  }
  if (kind === 'status' && !active) {
    return 'سيُعاد تفعيل الحساب، وقد يستعيد صاحبه الأدوار والصلاحيات الممنوحة له فورًا. هل تريد المتابعة؟';
  }
  if (kind === 'sessions') {
    return 'ستُسحب الجلسات الحالية، وسيحتاج صاحب الحساب إلى تسجيل الدخول مجددًا. هل تريد المتابعة؟';
  }
  return null;
}
