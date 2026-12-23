'use server';
import { revalidatePath, revalidateTag } from 'next/cache';
import { requireStaff } from '@/lib/access/server';
import { hasPermission } from '@/lib/access/types';
import type { ProductResult } from '@/lib/product/types';
import { ABOUT_KINDS, isAboutId, parseAboutList, type AboutKind, type AboutStatus } from './data';
import { ABOUT_TAG } from './documents';

const value = (form: FormData, key: string) => typeof form.get(key) === 'string' ? String(form.get(key)).trim() : '';

function failure(code: string | undefined, message: string): ProductResult {
  if (code === '40001') return { error: 'عدّل شخص آخر هذا الملف أو تغيّرت حالته. حدّث الصفحة وأعد المحاولة.' };
  if (code === '42501') return { error: 'تعذر تأكيد صلاحية الجلسة. أعد تسجيل الدخول.' };
  if (/not ready|file/i.test(message)) return { error: 'لا يمكن نشر ملف لم يكتمل رفعه. أعد رفع الملف.' };
  if (code === '23514' || code === '22023') return { error: 'تحقق من البيانات: العنوان 3 أحرف على الأقل، والوصف حتى 300 حرف.' };
  return { error: 'لم يكتمل الطلب. حدّث الصفحة وحاول مجددًا.' };
}
async function administrator() {
  const access = await requireStaff();
  if (!hasPermission(access.context, 'legal.manage')) throw new Error('Administrator access required');
  return access.db;
}
function refresh() {
  revalidateTag(ABOUT_TAG, { expire: 0 });
  revalidatePath('/about'); revalidatePath('/admin/about'); revalidatePath('/', 'layout');
}

export async function updateAboutDocument(_: ProductResult, form: FormData): Promise<ProductResult> {
  const db = await administrator();
  const target = value(form, 'id'), title = value(form, 'title'), description = value(form, 'description'), kind = value(form, 'kind');
  const revision = Number(value(form, 'revision'));
  if (!isAboutId(target) || !(ABOUT_KINDS as readonly string[]).includes(kind) || title.length < 3 || title.length > 120 || description.length > 300 || !Number.isSafeInteger(revision) || revision < 1)
    return { error: 'تحقق من البيانات: العنوان 3 أحرف على الأقل، والوصف حتى 300 حرف.' };
  const { error } = await db.rpc('about_doc_update', {
    target, doc_kind: kind as AboutKind, doc_title: title, doc_description: description,
    download: form.get('download') === 'on', make_featured: form.get('featured') === 'on', expected_revision: revision,
  });
  if (error) return failure(error.code, error.message);
  refresh();
  return { message: 'حُفظت التعديلات.' };
}

const TARGETS: readonly AboutStatus[] = ['draft', 'published', 'archived'];
const DONE: Record<AboutStatus, string> = {
  published: 'نُشر الملف وأصبح ظاهرًا للزوار في صفحة «تعرّف على راز».',
  draft: 'أُعيد الملف مسودة، ولم يعد ظاهرًا للزوار.',
  archived: 'أُرشف الملف ولم يعد ظاهرًا للزوار. يمكنك استعادته مسودة لاحقًا.',
};

export async function setAboutDocumentStatus(_: ProductResult, form: FormData): Promise<ProductResult> {
  const db = await administrator();
  const target = value(form, 'id'), next = value(form, 'status') as AboutStatus, revision = Number(value(form, 'revision'));
  if (!isAboutId(target) || !TARGETS.includes(next) || !Number.isSafeInteger(revision) || revision < 1) return { error: 'تعذر تحديد الملف. حدّث الصفحة وأعد المحاولة.' };
  const { error } = await db.rpc('about_doc_set_status', { target, new_status: next, expected_revision: revision });
  if (error) return failure(error.code, error.message);
  refresh();
  return { message: DONE[next] };
}

/** Called by the upload screen after the browser has stored and confirmed a new file: revalidates the public page and the list. */
export async function refreshAboutDocuments(): Promise<void> {
  await administrator();
  refresh();
}

/** «انشر الآن» right after an upload: the revision is read here, so the browser never has to guess it. */
export async function publishUploadedAboutDocument(id: string): Promise<ProductResult> {
  const db = await administrator();
  if (!isAboutId(id)) return { error: 'تعذر تحديد الملف.' };
  const { data, error: listError } = await db.rpc('about_docs_admin');
  const doc = parseAboutList(data).find(item => item.id === id);
  if (listError || !doc) return { error: 'رُفع الملف وحُفظ مسودة، لكن تعذر نشره. انشره من القائمة.' };
  const { error } = await db.rpc('about_doc_set_status', { target: id, new_status: 'published', expected_revision: doc.revision });
  if (error) return failure(error.code, error.message);
  refresh();
  return { message: DONE.published };
}
