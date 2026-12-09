'use server';
import { revalidatePath } from 'next/cache';
import { requireStaff } from '@/lib/access/server';
import { fromMakkahInput, normalizeDigits, UUID_PATTERN } from '@/lib/training/validation';
import { productModulesEnabled } from './config';
import type { ProductResult } from './types';
import { editFailure } from './edit-failure';

const value = (form: FormData, key: string) => typeof form.get(key) === 'string' ? String(form.get(key)).trim() : '';
const integer = (form: FormData, key: string) => { const v = normalizeDigits(value(form, key)); return /^\d{1,6}$/.test(v) ? Number(v) : null; };

function refresh(offering: string, kind?: string, id?: string) {
  for (const root of [`/admin/operations/${offering}`, `/trainer/learning/${offering}`, `/my-courses/${offering}`]) {
    revalidatePath(root);
    if (kind === 'assignment' && id) revalidatePath(`${root}/assignments/${id}`);
  }
  revalidatePath(`/admin/training/offerings/${offering}`); revalidatePath(`/my-courses/${offering}/learn`);
}

/** Collect only the fields the form actually sent (a locked field is rendered disabled and never arrives). */
function changesFrom(kind: string, form: FormData): Record<string, unknown> | null {
  const changes: Record<string, unknown> = {};
  const text = (key: string, db = key) => { if (form.has(key)) changes[db] = value(form, key); };
  const when = (key: string) => { if (form.has(key)) { const parsed = fromMakkahInput(value(form, key)); if (!parsed) throw new Error('date'); changes[key] = parsed; } };
  const whole = (key: string, db = key, scale = 1) => { if (form.has(key)) { const v = integer(form, key); if (v === null) throw new Error('number'); changes[db] = v * scale; } };
  text('title');
  if (kind === 'assignment') { text('instructions'); when('available_from'); when('due_at'); whole('max_submissions'); whole('max_score'); whole('pass_score'); }
  else if (kind === 'feedback') { text('question'); when('available_from'); when('available_until'); }
  else {
    text('instructions'); when('available_from'); when('available_until'); whole('duration_minutes'); whole('max_attempts'); whole('pass_percent', 'pass_bps', 100);
    if (form.has('question_count')) {
      const count = Number(value(form, 'question_count')), questions = [];
      if (!Number.isInteger(count) || count < 1 || count > 30) throw new Error('questions');
      for (let i = 0; i < count; i++) {
        const choices = form.getAll(`choice_${i}`).map(v => typeof v === 'string' ? v.trim() : '');
        questions.push({ text: value(form, `question_${i}`), choices, correct: Number(value(form, `correct_${i}`)) });
      }
      changes.questions = questions;
    }
  }
  return changes;
}

export async function editActivity(_: ProductResult, form: FormData): Promise<ProductResult> {
  if (!productModulesEnabled()) return editFailure();
  const { db } = await requireStaff();
  const kind = value(form, 'kind'), id = value(form, 'activity_id'), offering = value(form, 'offering_id'), reason = value(form, 'reason'), version = integer(form, 'version');
  if (!['assignment', 'feedback', 'assessment'].includes(kind) || !UUID_PATTERN.test(id) || !UUID_PATTERN.test(offering) || version === null || reason.length < 3 || reason.length > 500) return { error: 'اكتب سبب التعديل (٣ أحرف على الأقل) وراجع الحقول.' };
  let changes: Record<string, unknown> | null;
  try { changes = changesFrom(kind, form); } catch { return { error: 'راجع التواريخ والأرقام والأسئلة المدخلة.' }; }
  // The pass mark of a quiz is posted as a percentage; the other numbers are posted as they are.
  const { data, error } = await db.rpc('activity_update', { kind, target_id: id, expected_version: version, changes, reason });
  if (error) return editFailure(error);
  refresh(offering, kind, id);
  const fields = Array.isArray(data?.changed_fields) ? data.changed_fields.length : 0;
  return { message: `حُفظ التعديل كنسخة جديدة (${data?.version ?? ''}) مع سبب التعديل في السجل. عدد الحقول المتغيرة: ${fields}.` };
}
export async function deleteActivity(_: ProductResult, form: FormData): Promise<ProductResult> {
  if (!productModulesEnabled()) return editFailure();
  const { db } = await requireStaff();
  const kind = value(form, 'kind'), id = value(form, 'activity_id'), offering = value(form, 'offering_id'), reason = value(form, 'reason'), version = integer(form, 'version');
  if (!['assignment', 'feedback', 'assessment'].includes(kind) || !UUID_PATTERN.test(id) || !UUID_PATTERN.test(offering) || version === null || reason.length < 3 || reason.length > 500 || form.get('confirmed') !== 'on') return { error: 'اكتب سبب الحذف وأكّد أنك تفهم أنه نهائي.' };
  const { error } = await db.rpc('activity_delete', { kind, target_id: id, expected_version: version, reason });
  if (error) return editFailure(error);
  refresh(offering, kind, id);
  return { message: 'حُذف العنصر. بقيت آخر نسخة منه وسبب الحذف في سجل التدقيق.' };
}
export async function editMaterial(_: ProductResult, form: FormData): Promise<ProductResult> {
  if (!productModulesEnabled()) return editFailure();
  const { db } = await requireStaff();
  const offering = value(form, 'offering_id'), material = value(form, 'material_id'), version = integer(form, 'version'), reason = value(form, 'reason');
  const start = fromMakkahInput(value(form, 'available_from')), end = value(form, 'available_until') ? fromMakkahInput(value(form, 'available_until')) : null;
  const title = value(form, 'title'), body = typeof form.get('body') === 'string' ? String(form.get('body')) : '', url = value(form, 'url');
  if (!UUID_PATTERN.test(offering) || !UUID_PATTERN.test(material) || version === null || reason.length < 3 || reason.length > 500 || title.length < 2 || title.length > 180 || body.length > 20000 || !start || (value(form, 'available_until') && !end)) return { error: 'اكتب سبب التعديل وراجع العنوان والمواعيد.' };
  if (url) { try { const link = new URL(url); if (link.protocol !== 'https:' || link.username || link.password) return { error: 'الرابط الخارجي يجب أن يبدأ بـ https.' }; } catch { return { error: 'الرابط الخارجي غير صالح.' }; } }
  const { error } = await db.rpc('learning_material_edit', { target_offering: offering, material_id: material, title, body, url, published: form.get('published') === 'on', available_from: start, available_until: end, expected_version: version, reason });
  if (error) return editFailure(error);
  refresh(offering);
  return { message: 'حُفظت نسخة جديدة من المادة مع سبب التعديل.' };
}
export async function deleteMaterial(_: ProductResult, form: FormData): Promise<ProductResult> {
  if (!productModulesEnabled()) return editFailure();
  const { db } = await requireStaff();
  const offering = value(form, 'offering_id'), material = value(form, 'material_id'), version = integer(form, 'version'), reason = value(form, 'reason');
  if (!UUID_PATTERN.test(offering) || !UUID_PATTERN.test(material) || version === null || reason.length < 3 || reason.length > 500 || form.get('confirmed') !== 'on') return { error: 'اكتب سبب الحذف وأكّد القرار.' };
  const { error } = await db.rpc('learning_material_delete', { target_offering: offering, material_id: material, expected_version: version, reason });
  if (error) return editFailure(error);
  refresh(offering);
  return { message: 'أُخفيت المادة عن المتدربين. تبقى نسخها وملفاتها محفوظة في السجل.' };
}
