'use client';

import Link from 'next/link';
import { useActionState, useEffect, useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import { changeRole } from '@/app/admin/accounts/actions';
import type { ActionResult } from '@/lib/access/types';

export function TrainingAccessCard({ userId, enabled, mfaRecent }: { userId: string; enabled: boolean; mfaRecent: boolean }) {
  const [state, action, pending] = useActionState<ActionResult, FormData>(changeRole, {});
  const [reason, setReason] = useState('إدارة وتشغيل الدورات والدفعات في مركز راز');
  const reasonId = useId();
  const router = useRouter();
  useEffect(() => {
    if (state.message) { router.push('/admin/training'); router.refresh(); }
  }, [state.message, router]);

  return <section id="training-access" className="panel workspace-note" aria-labelledby="training-access-title" style={{ marginBlockEnd: '1.5rem', scrollMarginBlockStart: '1rem' }}>
    <span className="eyebrow">الدورات والدفعات والمدربون</span><h2 id="training-access-title">إدارة التدريب</h2>
    {enabled ? <><p>دور إدارة التدريب مفعّل لحسابك. يمكنك إضافة التصنيفات والمدربين والدورات والدفعات والجلسات.</p><div className="actions"><Link className="button" href="/admin/training">فتح إدارة التدريب</Link></div></>
      : <><p>حسابك مدير للنظام. لإضافة الدورات والدفعات والجلسات، امنح حسابك أيضًا دور «إدارة التدريب» من هنا.</p>
        {mfaRecent ? <form action={action} className="form-stack workspace-note" aria-busy={pending}>
          <input type="hidden" name="user_id" value={userId} /><input type="hidden" name="role" value="training_admin" /><input type="hidden" name="enabled" value="true" />
          <label htmlFor={reasonId}>سبب منح الدور</label><textarea id={reasonId} name="reason" required minLength={8} maxLength={500} value={reason} onChange={event => setReason(event.target.value)} disabled={pending} aria-describedby={`${reasonId}-hint`} />
          <p className="hint" id={`${reasonId}-hint`}>يُضاف الدور إلى حسابك الحالي، ويُحفظ الإجراء وسببه في السجل.</p>
          <div><button className="button" disabled={pending}>{pending ? 'جارٍ منح الدور…' : 'منح حسابي دور إدارة التدريب وفتح القسم'}</button></div>
          <div role="status" aria-live="polite">{state.error && <><p className="form-error">{state.error}</p><Link href="/staff/mfa">تأكيد التحقق الإضافي</Link></>}{state.message && <p>تم منح الدور. جارٍ فتح إدارة التدريب…</p>}</div>
        </form> : <div className="notice workspace-note"><p>أكد التحقق الإضافي أولًا، ثم عد إلى هذه الصفحة لمنح الدور وفتح إدارة التدريب.</p><div className="actions"><Link className="button" href="/staff/mfa">تأكيد التحقق الإضافي</Link></div></div>}
      </>}
  </section>;
}
