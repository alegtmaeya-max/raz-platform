'use server';
// Delete / archive / restore for every entity (package 11ج-2). The database decides: this layer fetches the preview, then confirms with the
// version the dialog showed, so a record changed in between is refused instead of silently deleted.
import { revalidatePath } from 'next/cache';
import { revalidateCatalog } from '@/lib/catalog-revalidate';
import { readAccess } from '@/lib/access/server';
import { staffAccessDecision } from '@/lib/access/types';
import type { Permission } from '@/lib/access/permissions';
import { callAdminUsers } from '@/lib/admin-users/edge';
import { parsePlan, REMOVAL_ENTITIES, type RemovalEntity, type RemovalPlan } from './plan';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export type PreviewResult = { plan?: RemovalPlan; error?: string };
export type ApplyResult = { ok?: true; message?: string; error?: string };

const TRAINING = ['category', 'course', 'offering', 'session'] as const;
const ACTIVITY = ['assignment', 'assessment', 'feedback'] as const;
const isEntity = (v: unknown): v is RemovalEntity => typeof v === 'string' && (REMOVAL_ENTITIES as readonly string[]).includes(v);
const isTraining = (e: RemovalEntity): e is typeof TRAINING[number] => (TRAINING as readonly string[]).includes(e);

async function staff(permission: Permission) {
  const access = await readAccess();
  if (access.kind !== 'session') return { error: 'تعذر التحقق من الجلسة. أعد تسجيل الدخول ثم حاول مجددًا.' } as const;
  if (access.context.must_change_password) return { error: 'غيّر كلمة المرور المؤقتة أولًا.' } as const;
  // Learning editors (activities, materials) are checked by the database itself; staff only need to be signed in with a staff role.
  if (staffAccessDecision(access.context, permission, permission === 'users.manage') !== 'allow') return { error: 'هذه العملية غير متاحة لصلاحيات حسابك الحالية.' } as const;
  return { db: access.db } as const;
}
const permissionFor = (e: RemovalEntity): Permission | null => (e === 'user' ? 'users.manage' : isTraining(e) ? 'training.manage' : null);
async function actor(entity: RemovalEntity) {
  const permission = permissionFor(entity);
  if (permission) return staff(permission);
  const access = await readAccess();
  if (access.kind !== 'session') return { error: 'تعذر التحقق من الجلسة. أعد تسجيل الدخول ثم حاول مجددًا.' } as const;
  return { db: access.db } as const;
}

function failureMessage(code?: string): string {
  if (code === '40001') return 'تغيّر السجل بعد فتح هذه النافذة. أغلقها وأعد المحاولة لترى آخر حالة.';
  if (code === '42501') return 'ليست لديك صلاحية هذا الإجراء، أو انتهت جلستك. أعد تسجيل الدخول ثم حاول.';
  if (code === '23514') return 'لا يُسمح بالإجراء في الحالة الحالية للعنصر. أغلق النافذة وراجع آخر حالة.';
  if (code === '22023') return 'العنصر لم يعد موجودًا.';
  return 'تعذر تنفيذ الإجراء. حدّث الصفحة وتحقق من حالة العنصر قبل التكرار.';
}

function refresh() {
  revalidatePath('/admin', 'layout'); revalidatePath('/courses', 'layout'); revalidatePath('/'); revalidatePath('/trainer', 'layout'); revalidatePath('/my-courses', 'layout');
  revalidateCatalog();
}

function previewCall(entity: RemovalEntity, id: string): [string, Record<string, unknown>] {
  if (isTraining(entity)) return [`training_${entity}_delete_preview`, { target: id }];
  if (entity === 'user') return ['admin_user_delete_preview', { target: id }];
  return ['activity_delete_preview', { kind: entity, target_id: id }];
}

export async function previewRemoval(entity: string, id: string): Promise<PreviewResult> {
  if (!isEntity(entity) || !UUID.test(id)) return { error: 'العنصر غير صالح.' };
  const who = await actor(entity);
  if ('error' in who) return { error: who.error };
  const [name, args] = previewCall(entity, id);
  const { data, error } = await who.db.rpc(name, args);
  if (error) return { error: failureMessage(error.code) };
  const plan = parsePlan(data);
  return plan ? { plan } : { error: 'تعذر قراءة نتيجة المعاينة. حدّث الصفحة وأعد المحاولة.' };
}

const DONE: Record<string, string> = { deleted: 'تم الحذف.', archived: 'تمت الأرشفة.', closed: 'تم الإغلاق.', refused: '' };

export async function applyRemoval(entity: string, id: string, version: number): Promise<ApplyResult> {
  if (!isEntity(entity) || !UUID.test(id) || !Number.isSafeInteger(version)) return { error: 'العنصر غير صالح.' };
  const who = await actor(entity);
  if ('error' in who) return { error: who.error };
  if (entity === 'user') {
    // The preview is repeated on the server: the account is deleted only if the database still says it is unused.
    const { data, error } = await who.db.rpc('admin_user_delete_preview', { target: id });
    if (error) return { error: failureMessage(error.code) };
    const plan = parsePlan(data);
    if (!plan || plan.version !== version) return { error: failureMessage('40001') };
    if (plan.action === 'refuse') return { error: 'لا يُسمح بالإجراء في الحالة الحالية للحساب.' };
    const result = await callAdminUsers(who.db, { action: plan.action === 'delete' ? 'delete' : 'archive', user_id: id });
    if (!result.ok) return { error: result.error };
    refresh();
    return { ok: true, message: plan.action === 'delete' ? DONE.deleted : DONE.archived };
  }
  const [name, args]: [string, Record<string, unknown>] = isTraining(entity)
    ? [`training_${entity}_delete_or_archive`, { target: id, expected_version: version }]
    : ['activity_delete_or_close', { kind: entity, target_id: id, expected_version: version }];
  const { data, error } = await who.db.rpc(name, args);
  if (error) return { error: failureMessage(error.code) };
  const result = (data as { result?: string } | null)?.result ?? '';
  if (result === 'refused') return { error: 'لا يُسمح بالإجراء في الحالة الحالية للعنصر. أغلق النافذة وراجع آخر حالة.' };
  if (!DONE[result]) return { error: 'تعذر تأكيد نتيجة الإجراء. حدّث الصفحة للتحقق.' };
  refresh();
  return { ok: true, message: DONE[result] };
}

/** Bringing back what the dialog archived: categories, sessions, accounts, closed activities and removed materials. Courses and offerings use the existing «استعادة كمسودة». */
export async function restoreRemoved(entity: string, id: string, version: number, offeringId?: string): Promise<ApplyResult> {
  if (!isEntity(entity) && entity !== 'material') return { error: 'العنصر غير صالح.' };
  if (!UUID.test(id) || !Number.isSafeInteger(version) || (offeringId && !UUID.test(offeringId))) return { error: 'العنصر غير صالح.' };
  if (entity === 'course' || entity === 'offering') return { error: 'استعد الدورة والدفعة من زر «استعادة كمسودة».' };
  const who = entity === 'material' ? await actor('assignment') : await actor(entity as RemovalEntity);
  if ('error' in who) return { error: who.error };
  if (entity === 'user') {
    const result = await callAdminUsers(who.db, { action: 'unarchive', user_id: id });
    if (!result.ok) return { error: result.error };
  } else {
    const [name, args]: [string, Record<string, unknown>] =
      entity === 'category' || entity === 'session' ? ['training_restore', { entity, target: id, expected_version: version }]
      : entity === 'material' ? ['learning_material_restore', { target_offering: offeringId, material_id: id, expected_version: version }]
      : ['activity_reopen', { kind: entity, target_id: id }];
    if (entity === 'material' && !offeringId) return { error: 'العنصر غير صالح.' };
    const { error } = await who.db.rpc(name, args);
    if (error) return { error: failureMessage(error.code) };
  }
  refresh();
  return { ok: true, message: entity === 'material' ? 'استُعيدت المادة كمسودة غير منشورة؛ انشرها عندما تكون جاهزة.' : 'تمت الاستعادة.' };
}
