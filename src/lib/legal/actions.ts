'use server';
import { revalidatePath, revalidateTag } from 'next/cache';
import { requireStaff } from '@/lib/access/server';
import type { ProductResult } from '@/lib/product/types';
import { LEGAL_TAG } from './documents';
import { LEGAL_DOC_TYPES, type LegalDocType } from './documents-data';

const value = (form: FormData, key: string) => typeof form.get(key) === 'string' ? String(form.get(key)).trim() : '';

function failure(code: string | undefined, message: string): ProductResult {
  if (code === '40001') return { error: 'عدّل شخص آخر هذا النص أو تغيّرت المسودة. حدّث الصفحة وراجعها ثم أعد المحاولة.' };
  if (code === '42501') return { error: 'تعذر تأكيد صلاحية الجلسة. أعد تسجيل الدخول.' };
  if (/Placeholders remain/i.test(message)) return { error: 'لا يمكن النشر: ما زالت في النص أقواس مربعة [ ] لم تُملأ. أكمل المواضع المطلوبة ثم احفظ المسودة وانشرها.' };
  if (/No changes to publish/i.test(message)) return { error: 'لا يوجد تغيير عن النسخة المنشورة حاليًا.' };
  if (/No draft/i.test(message)) return { error: 'لا توجد مسودة محفوظة للنشر. احفظ المسودة أولًا.' };
  return { error: 'لم يكتمل الطلب. تحقق من العنوان والنص وسبب التعديل ثم حاول مجددًا.' };
}
function documentType(form: FormData): LegalDocType | null {
  const kind = value(form, 'kind');
  return (LEGAL_DOC_TYPES as readonly string[]).includes(kind) ? kind as LegalDocType : null;
}
async function administrator() {
  const access = await requireStaff();
  if (!access.context.roles.includes('system_admin') && !access.context.roles.includes('training_admin')) throw new Error('Administrator access required');
  return access.db;
}
function refresh(kind: LegalDocType) {
  revalidateTag(LEGAL_TAG, { expire: 0 });
  revalidatePath('/admin/legal'); revalidatePath(`/${kind}`); revalidatePath('/', 'layout');
}

export async function saveLegalDraft(_: ProductResult, form: FormData): Promise<ProductResult> {
  const db = await administrator();
  const kind = documentType(form), title = value(form, 'title'), reason = value(form, 'reason');
  const body = typeof form.get('body') === 'string' ? String(form.get('body')).replace(/\r\n?/g, '\n').trim() : '';
  const revision = Number(value(form, 'revision'));
  if (!kind || !Number.isSafeInteger(revision) || revision < 0 || title.length < 3 || title.length > 180 || body.length < 20 || body.length > 60000
    || reason.length < 3 || reason.length > 500) return { error: 'تحقق من البيانات: العنوان 3 أحرف على الأقل، والنص 20 حرفًا على الأقل، وسبب التعديل مطلوب.' };
  const { error } = await db.rpc('legal_save_draft', { kind, new_title: title, new_body: body, expected_revision: revision, reason });
  if (error) return failure(error.code, error.message);
  refresh(kind);
  return { message: 'حُفظت المسودة. لم تُنشر بعد ولا تظهر للزوار.' };
}

export async function publishLegalDocument(_: ProductResult, form: FormData): Promise<ProductResult> {
  const db = await administrator();
  const kind = documentType(form), reason = value(form, 'reason');
  const revision = Number(value(form, 'revision'));
  if (!kind || !Number.isSafeInteger(revision) || revision < 1 || reason.length < 3 || reason.length > 500 || form.get('confirm') !== 'on')
    return { error: 'أكّد النشر واكتب سبب الاعتماد.' };
  const { error } = await db.rpc('legal_publish', { kind, expected_revision: revision, reason });
  if (error) return failure(error.code, error.message);
  refresh(kind);
  return { message: 'نُشر النص باعتباره إصدارًا جديدًا. أصبح ظاهرًا للزوار.' };
}
