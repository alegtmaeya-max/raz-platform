'use server';
import { revalidatePath } from 'next/cache';
import { requireStaff } from '@/lib/access/server';
import { productModulesEnabled } from './config';
import { parseRuleForm } from './certificate-rules';
import type { ProductResult } from './types';

function failure(error: { code?: string; message?: string } | null): ProductResult {
  if (error?.code === '42501') return { error: 'تحتاج إلى صلاحية الشهادات. سجّل الدخول مجددًا إن انتهت جلستك.' };
  if (error?.message?.includes('unavailable')) return { error: 'الدورة أو الدفعة غير متاحة. حدّث الصفحة وحاول مجددًا.' };
  if (error?.code === '22023') return { error: 'القاعدة غير صالحة. راجع الحقول وحاول مجددًا.' };
  return { error: 'لم يكتمل الحفظ. حاول مجددًا.' };
}

/** Saves a new immutable version of an eligibility rule. It affects only certificates that have not been issued yet. */
export async function saveCertificateRule(_: ProductResult, form: FormData): Promise<ProductResult> {
  if (!productModulesEnabled()) return { error: 'وحدة الشهادات غير مفعلة في هذه البيئة.' };
  const parsed = parseRuleForm(form);
  if ('error' in parsed) return { error: parsed.error };
  const { db } = await requireStaff('certificates.issue');
  const { data, error } = await db.rpc('certificate_rule_save', {
    scope: parsed.target.scope, target: parsed.target.scope === 'default' ? null : parsed.target.id,
    min_attendance_bps: parsed.min_attendance_bps, require_assessments: parsed.require_assessments, require_assignments: parsed.require_assignments, reason: parsed.reason,
  });
  if (error || !data || typeof data.version !== 'number') return failure(error);
  revalidatePath('/admin/certificates/rules');
  revalidatePath('/admin/certificates/offerings', 'layout');
  return { message: `حُفظت النسخة ${data.version.toLocaleString('ar-SA')}. تُطبَّق من الآن على من لم تصدر شهادته بعد، ولا تتغير الشهادات الصادرة.` };
}
