/** Rules for the bulk actions on the offerings table. Pure helpers shared by the page, the dialog and the server action. */
export const BULK_MAX = 25;
export const BULK_ACTIONS = ['assign_trainer', 'close_registration'] as const;
export type BulkAction = typeof BULK_ACTIONS[number];

export const BULK_LABELS: Record<BulkAction, string> = { assign_trainer: 'إسناد مدرب', close_registration: 'إغلاق التسجيل' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const isUuid = (value: unknown): value is string => typeof value === 'string' && UUID.test(value);
export const isBulkAction = (value: unknown): value is BulkAction => typeof value === 'string' && (BULK_ACTIONS as readonly string[]).includes(value);

/** Which selected rows an action can touch. The database refuses the whole call if one row is not eligible, so the dialog says so first. */
export function bulkEligible(action: BulkAction, row: { status: string }): boolean {
  return action === 'close_registration' ? row.status === 'published' : row.status !== 'archived';
}

export type BulkInput = { action: BulkAction; ids: string[]; trainerUserId: string | null; reason: string };

export function parseBulkInput(raw: { action: unknown; ids: unknown; trainerUserId: unknown; reason: unknown }): { value: BulkInput } | { error: string } {
  if (!isBulkAction(raw.action)) return { error: 'الإجراء غير صالح.' };
  if (!Array.isArray(raw.ids) || raw.ids.length < 1 || !raw.ids.every(isUuid)) return { error: 'اختر دفعة واحدة على الأقل.' };
  const ids = [...new Set(raw.ids as string[])];
  if (ids.length > BULK_MAX) return { error: `يمكن تنفيذ الإجراء على ${BULK_MAX} دفعة كحد أقصى في المرة الواحدة.` };
  let trainerUserId: string | null = null;
  if (raw.action === 'assign_trainer') {
    if (!isUuid(raw.trainerUserId)) return { error: 'اختر المدرب.' };
    trainerUserId = raw.trainerUserId;
  }
  const reason = typeof raw.reason === 'string' ? raw.reason.trim().slice(0, 300) : '';
  return { value: { action: raw.action, ids, trainerUserId, reason } };
}

export function bulkFailureMessage(code?: string): string {
  if (code === '42501') return 'ليست لديك صلاحية هذا الإجراء، أو انتهت جلستك. أعد تسجيل الدخول ثم حاول.';
  if (code === '40001') return 'تغيّرت إحدى الدفعات بعد تحميل الصفحة. حدّث الصفحة وأعد المحاولة، ولم يتغير شيء.';
  if (code === '23514') return 'تعذر الإجراء على إحدى الدفعات (مثلًا لا يمكن إسناد هذا المدرب). لم يتغير شيء في أي دفعة.';
  if (code === '22023') return 'إحدى الدفعات المختارة لا تقبل هذا الإجراء في حالتها الحالية. لم يتغير شيء في أي دفعة.';
  return 'تعذر تنفيذ الإجراء. لم يتغير شيء، حدّث الصفحة وأعد المحاولة.';
}
