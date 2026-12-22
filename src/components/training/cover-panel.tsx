'use client';
import { useActionState } from 'react';
import { removeCourseCover, uploadCourseCover } from '@/lib/training/cover-actions';
import { CourseCover } from '@/components/course-cover';
import { COVER_MAX_BYTES } from '@/lib/course-covers';
import type { ProductResult } from '@/lib/product/types';

/** Cover picture of a course: shows what visitors see (the uploaded cover or the category's default), and replaces or removes it. */
export function CoverPanel({ courseId, version, title, coverPath, categorySlug, supabaseUrl }: {
  courseId: string; version: number; title: string; coverPath: string | null; categorySlug: string | null; supabaseUrl: string | null;
}) {
  const [uploadState, upload, uploading] = useActionState<ProductResult, FormData>(uploadCourseCover, {});
  const [removeState, remove, removing] = useActionState<ProductResult, FormData>(removeCourseCover, {});
  const state = uploadState.error || uploadState.message ? uploadState : removeState;
  const mb = COVER_MAX_BYTES / 1024 / 1024;
  return <section className="panel training-editor-card" aria-labelledby="cover-heading">
    <div className="training-section-heading"><div><h2 id="cover-heading">صورة الغلاف</h2>
      <p className="hint">تظهر في بطاقة الدورة وصفحتها. JPEG أو PNG أو WebP، حتى {mb} ميغابايت. إن لم ترفع صورة تظهر صورة افتراضية للتصنيف.</p></div></div>
    <div style={{ maxInlineSize: '24rem', borderRadius: '12px', overflow: 'hidden', marginBlockEnd: '1rem' }}>
      <CourseCover title={title} extras={{ cover_path: coverPath, sessions: null, hours: null, seats_left: null, rating: null }} categorySlug={categorySlug} supabaseUrl={supabaseUrl} />
    </div>
    <form action={upload} className="form-stack" aria-busy={uploading}>
      <input type="hidden" name="course_id" value={courseId} /><input type="hidden" name="version" value={version} />
      <label htmlFor="cover-file">{coverPath ? 'استبدال الصورة' : 'رفع صورة'}</label>
      <input id="cover-file" name="cover" type="file" accept="image/jpeg,image/png,image/webp" required disabled={uploading || removing} />
      <button className="button secondary" disabled={uploading || removing}>{uploading ? 'جارٍ الرفع…' : 'رفع الصورة'}</button>
    </form>
    {coverPath && <form action={remove} className="form-stack" aria-busy={removing}>
      <input type="hidden" name="course_id" value={courseId} /><input type="hidden" name="version" value={version} />
      <button className="button secondary" disabled={uploading || removing}>{removing ? 'جارٍ الإزالة…' : 'إزالة الصورة'}</button>
    </form>}
    <div role="status" aria-live="polite">{state.error && <p className="form-error">{state.error}</p>}{state.message && <p>{state.message}</p>}</div>
  </section>;
}
