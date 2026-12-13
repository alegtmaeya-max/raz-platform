/** Arabic names of audit actions, shared by the audit log and the «إجراءاتي الأخيرة» list on /account. */
export const actionNames: Record<string, string> = {
  'roles.grant': 'منح دور', 'roles.revoke': 'سحب دور', 'users.create': 'إنشاء حساب', 'users.password_set': 'تعيين كلمة مرور مؤقتة', 'users.email_change': 'تعديل بريد حساب', 'users.name_change': 'تعديل اسم حساب', 'users.export': 'تصدير قائمة المتدربين', 'account.password_changed': 'تغيير كلمة المرور المؤقتة', 'roles.create': 'إنشاء دور', 'roles.update': 'تعديل دور', 'accounts.disable': 'إيقاف حساب', 'accounts.enable': 'تفعيل حساب', 'trainer.profile_update': 'تعديل ملف مدرب',
  'sessions.revoke_all': 'سحب جلسات', 'sessions.revoke_current': 'تسجيل خروج', 'roles.bootstrap': 'تهيئة المدير الأول', 'audit.read': 'مراجعة سجل الإجراءات',
  ...Object.fromEntries(Object.entries({ category: 'تصنيف', trainer: 'ملف مدرب', course: 'دورة', offering: 'دفعة', session: 'جلسة' }).flatMap(([entity, label]) => [[`training.${entity}.create`, `إنشاء ${label}`], [`training.${entity}.update`, `تعديل ${label}`]])),
  'training.course.transition': 'تغيير حالة دورة', 'training.offering.transition': 'تغيير حالة دفعة',
  'training.trainer.assign': 'تعيين مدرب', 'training.trainer.unassign': 'إزالة تعيين مدرب',
  'learning.assignment_edited': 'تعديل واجب', 'learning.assignment_deleted': 'حذف واجب', 'learning.assessment_edited': 'تعديل اختبار', 'learning.assessment_deleted': 'حذف اختبار',
  'learning.feedback_edited': 'تعديل تقييم تجربة', 'learning.feedback_deleted': 'حذف تقييم تجربة', 'learning.material_edited': 'تعديل مادة تعليمية', 'learning.material_deleted': 'حذف مادة تعليمية',
  'learning.results_exported': 'تنزيل نتائج المتدربين (CSV)',
  'learners.export': 'تصدير قائمة المتدربين (CSV)',
  'enrollments.dashboard_export': 'تصدير جدول الدفعات (CSV)', 'enrollments.report_exported': 'تصدير تقرير الدفعة (CSV)', 'enrollments.report_printed': 'طباعة تقرير الدفعة',
  'learning.roster_exported': 'تنزيل كشف المتدربين (CSV)',
  'session.delivery_started': 'بدء جلسة', 'session.delivery_ended': 'إنهاء جلسة', 'session.delivery_corrected': 'تصحيح سجل تنفيذ جلسة',
  'certificate.issued': 'إصدار شهادة', 'certificate.revoked': 'إلغاء شهادة',
  'profile.updated': 'تعديل الملف الشخصي', 'trainer_profile.submitted': 'إرسال ملف مدرب للاعتماد',
  'trainer_profile.approved': 'اعتماد ملف مدرب', 'trainer_profile.returned': 'إعادة ملف مدرب للتعديل',
};
