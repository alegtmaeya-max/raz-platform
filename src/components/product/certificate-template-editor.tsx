'use client';
import { useActionState, useState } from 'react';
import { saveCertificateTemplate } from '@/lib/product/certificate-template-actions';
import { MAX_SIGNATORIES, TEMPLATE_VARIABLES, type CertificateAsset, type TemplateContent } from '@/lib/product/certificate-template';
import type { ProductResult } from '@/lib/product/types';
import { CertificateSheet } from './certificate-sheet';

type Props = {
  course: string; courseTitle: string | null; initial: TemplateContent; assets: CertificateAsset[];
  startsAt: string; endsAt: string; issuedAt: string;
};

export function CertificateTemplateEditor({ course, courseTitle, initial, assets: initialAssets, startsAt, endsAt, issuedAt }: Props) {
  const blank = { name: '', title: '', asset_id: null };
  // Always three rows while editing, so a row keeps its place when another is cleared; empty rows are dropped for the preview and on save.
  const [content, setContent] = useState<TemplateContent>({ ...initial, signatories: Array.from({ length: MAX_SIGNATORIES }, (_, i) => initial.signatories[i] ?? blank) });
  const [assets, setAssets] = useState(initialAssets);
  const [upload, setUpload] = useState<{ pending: boolean; error?: string; message?: string }>({ pending: false });
  const [state, submit, pending] = useActionState<ProductResult, FormData>(saveCertificateTemplate, {});
  const set = <K extends keyof TemplateContent>(key: K, value: TemplateContent[K]) => setContent((c) => ({ ...c, [key]: value }));
  const logos = assets.filter((a) => a.kind === 'logo'), signatures = assets.filter((a) => a.kind === 'signature');
  const slotValue = (i: number) => content.signatories[i] ?? blank;
  const setSlot = (i: number, patch: Partial<TemplateContent['signatories'][number]>) => setContent((c) => ({
    ...c, signatories: Array.from({ length: MAX_SIGNATORIES }, (_, n) => n === i ? { ...(c.signatories[n] ?? blank), ...patch } : c.signatories[n] ?? blank) }));
  const previewContent: TemplateContent = { ...content, signatories: content.signatories.filter((s) => s.name.trim() && s.title.trim()) };

  async function uploadImage(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget, data = new FormData(form);
    setUpload({ pending: true });
    try {
      const response = await fetch('/admin/certificates/assets', { method: 'POST', body: data });
      const body = await response.json().catch(() => ({})) as Partial<CertificateAsset> & { error?: string };
      if (!response.ok || !body.id) { setUpload({ pending: false, error: body.error ?? 'تعذّر رفع الصورة.' }); return; }
      const added = body as CertificateAsset;
      setAssets((list) => list.some((a) => a.id === added.id) ? list : [added, ...list]);
      setUpload({ pending: false, message: 'رُفعت الصورة وصُغّرت. اخترها من القائمة أدناه.' });
      form.reset();
    } catch { setUpload({ pending: false, error: 'تعذّر رفع الصورة. تحقق من الاتصال.' }); }
  }

  return <div className="template-editor">
    <form action={submit} className="product-form panel" aria-busy={pending}>
      <input type="hidden" name="course" value={course} />
      <fieldset disabled={pending}>
        <label>عنوان الشهادة<input name="title" value={content.title} onChange={(e) => set('title', e.target.value)} required minLength={3} maxLength={80} /></label>
        <label>اسم الجهة<input name="institution_name" value={content.institution_name} onChange={(e) => set('institution_name', e.target.value)} required minLength={2} maxLength={100} /></label>
        <label>رقم ترخيص المؤسسة العامة للتدريب التقني والمهني (اختياري)<input name="license_number" dir="auto" value={content.license_number ?? ''} onChange={(e) => set('license_number', e.target.value)} maxLength={60} /></label>
        <label>نص الشهادة
          <textarea name="body" value={content.body} onChange={(e) => set('body', e.target.value)} required minLength={10} maxLength={1000} rows={7} />
        </label>
        <div className="template-variables" aria-label="المتغيرات المتاحة">
          <p className="hint">اكتب المتغير كما هو بين الأقواس وسيُستبدل ببيانات كل متدرب. كل سطر جديد يصير فقرة.</p>
          <ul>{TEMPLATE_VARIABLES.map((v) => <li key={v}><button type="button" className="button secondary" onClick={() => set('body', `${content.body}${content.body && !content.body.endsWith(' ') && !content.body.endsWith('\n') ? ' ' : ''}${v}`)}>{v}</button></li>)}</ul>
        </div>
        <label>اتجاه الصفحة (A4)
          <select name="orientation" value={content.orientation} onChange={(e) => set('orientation', e.target.value === 'portrait' ? 'portrait' : 'landscape')}>
            <option value="landscape">أفقي</option><option value="portrait">عمودي</option></select></label>
        <label>الشعار
          <select name="logo_asset_id" value={content.logo_asset_id ?? ''} onChange={(e) => set('logo_asset_id', e.target.value || null)}>
            <option value="">بلا شعار</option>{logos.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}</select></label>
        <h3>الموقّعون (حتى {MAX_SIGNATORIES.toLocaleString('ar-SA')})</h3>
        {Array.from({ length: MAX_SIGNATORIES }, (_, i) => <fieldset key={i} className="template-signatory"><legend>الموقّع {(i + 1).toLocaleString('ar-SA')}</legend>
          <label>الاسم<input name={`signatory_name_${i}`} value={slotValue(i).name} onChange={(e) => setSlot(i, { name: e.target.value })} maxLength={80} /></label>
          <label>الصفة<input name={`signatory_title_${i}`} value={slotValue(i).title} onChange={(e) => setSlot(i, { title: e.target.value })} maxLength={80} /></label>
          <label>صورة التوقيع
            <select name={`signatory_asset_${i}`} value={slotValue(i).asset_id ?? ''} onChange={(e) => setSlot(i, { asset_id: e.target.value || null })}>
              <option value="">بلا صورة</option>{signatures.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}</select></label>
        </fieldset>)}
        <label>سبب التعديل (يُحفظ في سجل الإجراءات)<textarea name="reason" required minLength={3} maxLength={500} rows={2} defaultValue="تحديث قالب الشهادة" /></label>
        <div className="actions">
          <button className="button" type="submit" name="operation" value="approve">{pending ? 'جارٍ الحفظ…' : 'اعتماد القالب'}</button>
          <button className="button secondary" type="submit" name="operation" value="draft">حفظ كمسودة</button>
        </div>
        <p className="hint">القالب المعتمد يُستعمل للشهادات التي تصدر بعده فقط؛ الشهادات الصادرة تحتفظ بنسختها ولا تتغير. المسودة تُحفظ ولا تُستعمل في الإصدار.</p>
      </fieldset>
      {state.error && <p role="alert" className="product-error">{state.error}</p>}
      {state.message && <p role="status">{state.message}</p>}
    </form>
    <form onSubmit={uploadImage} className="product-form panel" aria-busy={upload.pending}>
      <h3>رفع صورة جديدة</h3>
      <p className="hint">PNG أو JPEG أو WebP حتى 4 ميغابايت. تُصغَّر على الخادم وتُحوَّل إلى WebP (الشعار حتى 600×600 والتوقيع حتى 600×240). لا تُحذف الصور بعد الرفع لأن شهادات قد تستعملها.</p>
      <fieldset disabled={upload.pending}>
        <label>نوع الصورة<select name="kind" defaultValue="signature"><option value="signature">توقيع</option><option value="logo">شعار</option></select></label>
        <label>اسم للتمييز<input name="label" maxLength={80} placeholder="مثال: توقيع مدير التدريب" /></label>
        <label>الملف<input type="file" name="file" accept="image/png,image/jpeg,image/webp" required /></label>
        <button className="button secondary" type="submit">{upload.pending ? 'جارٍ الرفع والتصغير…' : 'رفع الصورة'}</button>
      </fieldset>
      {upload.error && <p role="alert" className="product-error">{upload.error}</p>}
      {upload.message && <p role="status">{upload.message}</p>}
    </form>
    <section aria-label="المعاينة" className="template-preview">
      <h3>معاينة حية</h3>
      <p className="hint">بيانات المعاينة تجريبية. المعاينة تتحدث أثناء الكتابة، وهي نفس القالب الذي يطبعه المتدرب.</p>
      <CertificateSheet data={{ learnerName: 'اسم المتدرب (مثال)', courseTitle: courseTitle ?? 'اسم الدورة (مثال)', hours: 12, startsAt, endsAt, issuedAt,
        number: 'RAZ-2026-00001', code: 'ABCD2345WXYZ', revoked: false, qr: '', template: previewContent, preview: true }} />
    </section>
  </div>;
}
