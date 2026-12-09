/** Arabic names of audit actions, shared by the audit log and the «إجراءاتي الأخيرة» list on /account. */
export const actionNames: Record<string, string> = {
  'roles.grant': 'منح دور', 'roles.revoke': 'سحب دور', 'users.create': 'إنشاء حساب', 'users.password_set': 'تعيين كلمة مرور مؤقتة', 'users.email_change': 'تعديل بريد حساب', 'users.name_change': 'تعديل اسم حساب', 'users.export': 'تصدير قائمة المتدربين', 'account.password_changed': 'تغيير كلمة المرور المؤقتة', 'roles.create': 'إنشاء دور', 'roles.update': 'تعديل دور', 'accounts.disable': 'إيقاف حساب', 'accounts.enable': 'تفعيل حساب', 'trainer.profile_update': 'تعديل ملف مدرب',
  'sessions.revoke_all': 'سحب جلسات', 'sessions.revoke_current': 'تسجيل خروج', 'roles.bootstrap': 'تهيئة المدير الأول', 'audit.read': 'مراجعة سجل الإجراءات',
  ...Object.fromEntries(Object.entries({ category: 'تصنيف', trainer: 'ملف مدرب', course: 'دورة', offering: 'دفعة', session: 'جلسة' }).flatMap(([entity, label]) => [[`training.${entity}.create`, `إنشاء ${label}`], [`training.${entity}.update`, `تعديل ${label}`]])),
  'training.course.transition': 'تغيير حالة دورة', 'training.offering.transition': 'تغيير حالة دفعة',
  'training.trainer.assign': 'تعيين مدرب', 'training.trainer.unassign': 'إزالة تعيين مدرب',
  'certificate.issued': 'إصدار شهادة', 'certificate.revoked': 'إلغاء شهادة',
  'profile.updated': 'تعديل الملف الشخصي', 'trainer_profile.submitted': 'إرسال ملف مدرب للاعتماد',
  'trainer_profile.approved': 'اعتماد ملف مدرب', 'trainer_profile.returned': 'إعادة ملف مدرب للتعديل',
};
