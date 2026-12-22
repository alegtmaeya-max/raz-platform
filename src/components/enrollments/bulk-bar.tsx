'use client';
import { useEffect, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { runBulkOfferings } from '@/lib/enrollments/bulk-actions';
import { BULK_LABELS, BULK_MAX, bulkEligible, type BulkAction } from '@/lib/enrollments/bulk';
import { Button } from '@/components/ui/button';
import { formatRange } from '@/lib/format/range';

export const BULK_FORM_ID = 'bulk-offerings';
type Row = { id: string; course_title: string; status: string; starts_at: string; ends_at: string };
const label = (r: Row) => `${r.course_title}، ${formatRange(r.starts_at, r.ends_at)}`;

/**
 * Bulk actions over the ticked rows of the offerings table (package 15هـ-4ب). The ticks are plain checkboxes tied to a form by id, so the
 * table stays a server component; this bar only counts them and opens one confirmation dialog. The database applies the action to
 * all of the chosen offerings or to none, and writes one audit entry that names them.
 */
export function BulkBar({ rows, trainers, canAssign, canClose }: { rows: Row[]; trainers: Array<{ id: string; name: string }>; canAssign: boolean; canClose: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const router = useRouter();
  const [chosen, setChosen] = useState<string[]>([]);
  const [action, setAction] = useState<BulkAction>(canAssign ? 'assign_trainer' : 'close_registration');
  const [trainer, setTrainer] = useState('');
  const [reason, setReason] = useState('');
  const [failure, setFailure] = useState('');
  const [done, setDone] = useState('');
  const [pending, start] = useTransition();

  useEffect(() => {
    const read = () => {
      const form = document.getElementById(BULK_FORM_ID) as HTMLFormElement | null;
      setChosen(form ? (new FormData(form).getAll('offering') as string[]) : []);
    };
    const onChange = (event: Event) => { if ((event.target as HTMLInputElement | null)?.form?.id === BULK_FORM_ID) read(); };
    document.addEventListener('change', onChange);
    read();
    return () => document.removeEventListener('change', onChange);
  }, [rows]);

  const picked = rows.filter(r => chosen.includes(r.id));
  const blocked = picked.filter(r => !bulkEligible(action, r));
  const tooMany = picked.length > BULK_MAX;
  const needsTrainer = action === 'assign_trainer';
  const ready = picked.length > 0 && !tooMany && blocked.length === 0 && (!needsTrainer || Boolean(trainer));

  const setAll = (value: boolean) => {
    document.querySelectorAll<HTMLInputElement>(`input[type="checkbox"][form="${BULK_FORM_ID}"]`).forEach(box => { box.checked = value; });
    setChosen(value ? rows.map(r => r.id) : []);
  };
  const open = () => { setFailure(''); setDone(''); dialog.current?.showModal(); };
  const close = () => dialog.current?.close();
  const confirm = () => {
    if (!ready) return;
    start(async () => {
      const result = await runBulkOfferings({ action, ids: picked.map(r => r.id), trainerUserId: needsTrainer ? trainer : null, reason }).catch(() => ({ error: 'تعذر الاتصال. أعد المحاولة.' }));
      if ('error' in result) { setFailure(result.error); return; }
      setDone(`تم تنفيذ «${BULK_LABELS[action]}» على ${result.count.toLocaleString('ar-SA-u-nu-latn')} من الدفعات.`);
      setAll(false); setReason(''); close(); router.refresh();
    });
  };

  if (!canAssign && !canClose) return null;
  return <div className="bulk-bar" role="region" aria-label="إجراءات جماعية على الدفعات">
    <form id={BULK_FORM_ID} onSubmit={event => event.preventDefault()} />
    <span className="bulk-count" role="status">{picked.length > 0 ? `اخترت ${picked.length.toLocaleString('ar-SA-u-nu-latn')} من الدفعات` : 'حدّد دفعات من الجدول لتنفيذ إجراء عليها دفعة واحدة'}</span>
    {picked.length > 0 && <>
      <Button variant="secondary" size="sm" onClick={open}>إجراء على المختارة</Button>
      <Button variant="ghost" size="sm" onClick={() => setAll(false)}>إلغاء التحديد</Button>
    </>}
    {picked.length === 0 && rows.length > 1 && <Button variant="ghost" size="sm" onClick={() => setAll(true)}>تحديد كل المعروضة</Button>}
    {done && <span className="hint" role="status">{done}</span>}
    <dialog ref={dialog} className="ui-dialog" aria-labelledby="bulk-title">
      <div className="ui-dialog-body" aria-busy={pending}>
        <h2 id="bulk-title">إجراء جماعي على {picked.length.toLocaleString('ar-SA-u-nu-latn')} من الدفعات</h2>
        <p>يُنفَّذ الإجراء على كل الدفعات المختارة أو لا يُنفَّذ على أيٍّ منها، ويُسجَّل في سجل التدقيق.</p>
        <ul className="bulk-picked" aria-label="الدفعات المختارة">{picked.slice(0, 5).map(r => <li key={r.id}>{label(r)}</li>)}{picked.length > 5 && <li>وغيرها ({(picked.length - 5).toLocaleString('ar-SA-u-nu-latn')})</li>}</ul>
        <label className="bulk-field">الإجراء
          <select value={action} onChange={event => { setAction(event.target.value as BulkAction); setFailure(''); }}>
            {canAssign && <option value="assign_trainer">{BULK_LABELS.assign_trainer}</option>}
            {canClose && <option value="close_registration">{BULK_LABELS.close_registration}</option>}
          </select>
        </label>
        {needsTrainer && <label className="bulk-field">المدرب
          <select value={trainer} onChange={event => setTrainer(event.target.value)}>
            <option value="">اختر المدرب</option>
            {trainers.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </label>}
        <label className="bulk-field">السبب (اختياري)
          <textarea rows={2} maxLength={300} value={reason} onChange={event => setReason(event.target.value)} />
        </label>
        {tooMany && <p className="form-error" role="alert">الحد الأقصى {BULK_MAX.toLocaleString('ar-SA-u-nu-latn')} دفعة في المرة الواحدة. ألغِ تحديد بعضها.</p>}
        {blocked.length > 0 && <div className="form-error" role="alert">
          <p>{action === 'close_registration' ? 'إغلاق التسجيل متاح للدفعات المنشورة فقط. ألغِ تحديد:' : 'لا يمكن إسناد مدرب لدفعة مؤرشفة. ألغِ تحديد:'}</p>
          <ul>{blocked.slice(0, 5).map(r => <li key={r.id}>{label(r)}</li>)}</ul>
          {blocked.length > 5 && <p>وغيرها ({(blocked.length - 5).toLocaleString('ar-SA-u-nu-latn')}).</p>}
        </div>}
        {failure && <p className="form-error" role="alert">{failure}</p>}
        <div className="ui-dialog-actions">
          <Button onClick={confirm} disabled={!ready || pending}>{pending ? 'جارٍ التنفيذ…' : `تنفيذ على ${picked.length.toLocaleString('ar-SA-u-nu-latn')} من الدفعات`}</Button>
          <Button variant="secondary" onClick={close} disabled={pending}>إلغاء</Button>
        </div>
      </div>
    </dialog>
  </div>;
}
