'use client';
import { useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { applyRemoval, previewRemoval, restoreRemoved } from '@/lib/removal/actions';
import { describePlan, type Dialog, type RemovalPlan } from '@/lib/removal/plan';
import { Button, type ButtonSize, type ButtonVariant } from './button';

type Common = { entity: string; id: string; size?: ButtonSize; variant?: ButtonVariant; className?: string };
type State = { phase: 'idle' } | { phase: 'loading' } | { phase: 'ready'; plan: RemovalPlan; dialog: Dialog } | { phase: 'error'; message: string };

/**
 * One dialog for delete, archive and close: it asks the database what WOULD happen, tells the person in words, and offers a single
 * confirm button. No typing of names, no reason. `afterHref` is where to go when the page being viewed no longer exists afterwards.
 */
export function RemovalButton({ entity, id, label = 'حذف', variant = 'danger', size, className, afterHref }: Common & { label?: string; afterHref?: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  const router = useRouter();
  const [state, setState] = useState<State>({ phase: 'idle' });
  const [pending, start] = useTransition();
  const [failure, setFailure] = useState('');
  const open = () => {
    setFailure(''); setState({ phase: 'loading' }); ref.current?.showModal();
    previewRemoval(entity, id).then((r) => setState(r.plan ? { phase: 'ready', plan: r.plan, dialog: describePlan(r.plan) } : { phase: 'error', message: r.error ?? 'تعذر قراءة المعاينة.' }))
      .catch(() => setState({ phase: 'error', message: 'تعذر الاتصال. أعد المحاولة.' }));
  };
  const close = () => ref.current?.close();
  const confirm = () => {
    if (state.phase !== 'ready') return;
    const plan = state.plan;
    start(async () => {
      const result = await applyRemoval(entity, id, plan.version).catch(() => ({ error: 'تعذر الاتصال. أعد المحاولة.' } as const));
      if ('error' in result && result.error) { setFailure(result.error); return; }
      close();
      if (afterHref && plan.action !== 'archive' && plan.action !== 'close') router.push(afterHref); else router.refresh();
    });
  };
  const titleId = `removal-${id}-${entity}`;
  return <>
    <Button variant={variant} size={size} className={className} onClick={open}>{label}</Button>
    <dialog ref={ref} className="ui-dialog" aria-labelledby={titleId} onClose={() => setState({ phase: 'idle' })}>
      <div className="ui-dialog-body" aria-busy={state.phase === 'loading' || pending}>
        {state.phase === 'loading' && <><h2 id={titleId}>جارٍ التحقق مما سيحدث…</h2><p role="status">لا يتغير شيء قبل تأكيدك.</p></>}
        {state.phase === 'error' && <><h2 id={titleId}>تعذر التحقق</h2><p className="form-error" role="alert">{state.message}</p></>}
        {state.phase === 'ready' && <>
          <h2 id={titleId}>{state.dialog.title}</h2>
          <p>{state.dialog.lead}</p>
          {state.dialog.because.length > 0 && <><p className="ui-dialog-label">السبب:</p><ul>{state.dialog.because.map((t) => <li key={t}>{t}</li>)}</ul></>}
          {state.dialog.effects.map((t) => <p key={t}>{t}</p>)}
          {failure && <p className="form-error" role="alert">{failure}</p>}
        </>}
        {state.phase === 'idle' && <h2 id={titleId}>{label}</h2>}
        <div className="ui-dialog-actions">
          {state.phase === 'ready' && state.dialog.confirm && <Button variant={state.dialog.confirm.variant} onClick={confirm} disabled={pending}>{pending ? 'جارٍ التنفيذ…' : state.dialog.confirm.label}</Button>}
          <Button variant="secondary" onClick={close} disabled={pending}>{state.phase === 'ready' && state.dialog.confirm ? 'إلغاء' : 'إغلاق'}</Button>
        </div>
      </div>
    </dialog>
  </>;
}

/** Brings back a category, a session, an account, a closed activity or a removed material. `version` is the one on the page. */
export function RestoreButton({ entity, id, version = 0, offeringId, label = 'استعادة', size, variant = 'secondary', className }: Common & { version?: number; offeringId?: string; label?: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [message, setMessage] = useState('');
  return <>
    <Button variant={variant} size={size} className={className} disabled={pending} onClick={() => start(async () => {
      const r = await restoreRemoved(entity, id, version, offeringId).catch(() => ({ error: 'تعذر الاتصال. أعد المحاولة.' } as const));
      if ('error' in r && r.error) setMessage(r.error); else { setMessage(''); router.refresh(); }
    })}>{pending ? 'جارٍ الاستعادة…' : label}</Button>
    {message && <span className="form-error" role="alert">{message}</span>}
  </>;
}
