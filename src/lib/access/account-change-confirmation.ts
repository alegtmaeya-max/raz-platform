export type AccountChangeKind = 'role' | 'status' | 'sessions';

export function accountChangeConfirmation(kind: AccountChangeKind, active: boolean, roleAction = ''): string | null {
  if (kind === 'role' && roleAction === 'false') {
    return 'سيُسحب الدور المحدد من الحساب، وقد يفقد صاحبه الوصول إلى الوظائف المرتبطة به. هل تريد المتابعة؟';
  }
  if (kind === 'status' && active) {
    return 'سيُوقف الحساب وتُرفض صلاحياته حتى إعادة تفعيله. هل تريد المتابعة؟';
  }
  if (kind === 'sessions') {
    return 'ستُسحب الجلسات الحالية، وسيحتاج صاحب الحساب إلى تسجيل الدخول مجددًا. هل تريد المتابعة؟';
  }
  return null;
}
