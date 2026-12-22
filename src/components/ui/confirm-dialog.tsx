'use client';
import { useRef, useState, useTransition, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { Button, type ButtonSize, type ButtonVariant } from './button';

export type ConfirmResult = { ok?: true; error?: string; redirectTo?: string };

/**
 * The one confirmation pop-up for sensitive actions (package 7هـ). It opens a native <dialog> (focus stays inside, Escape and the backdrop
 * close it), says in words what is about to happen, and runs the action only on the confirm button. The action returns an error to show
 * inside the dialog, or ok; on success the page is refreshed (or moved to `redirectTo`). Nothing runs before the person confirms.
 */
export function ConfirmButton({ label, title, lead, effects = [], confirmLabel, cancelLabel = 'تراجع', variant = 'danger', confirmVariant = 'danger', size, className, action }: {
  label: ReactNode; title: string; lead: string; effects?: string[]; confirmLabel: string; cancelLabel?: string;
  variant?: ButtonVariant; confirmVariant?: ButtonVariant; size?: ButtonSize; className?: string;
  action: () => Promise<ConfirmResult>;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const router = useRouter();
  const [pending, start] = useTransition();
  const [failure, setFailure] = useState('');
  const id = useRef(`confirm-${Math.random().toString(36).slice(2, 9)}`).current;
  const close = () => ref.current?.close();
  const confirm = () => start(async () => {
    const result = await action().catch(() => ({ error: 'تعذر الاتصال. أعد المحاولة.' } as ConfirmResult));
    if (result.error) { setFailure(result.error); return; }
    close();
    if (result.redirectTo) router.push(result.redirectTo); else router.refresh();
  });
  return <>
    <Button variant={variant} size={size} className={className} onClick={() => { setFailure(''); ref.current?.showModal(); }}>{label}</Button>
    <dialog ref={ref} className="ui-dialog" role="alertdialog" aria-labelledby={`${id}-title`} aria-describedby={`${id}-lead`} onCancel={(event) => { if (pending) event.preventDefault(); }}>
      <div className="ui-dialog-body" aria-busy={pending}>
        <h2 id={`${id}-title`}>{title}</h2>
        <p id={`${id}-lead`}>{lead}</p>
        {effects.map((text) => <p key={text}>{text}</p>)}
        {failure && <p className="form-error" role="alert">{failure}</p>}
        <div className="ui-dialog-actions">
          <Button variant={confirmVariant} onClick={confirm} disabled={pending}>{pending ? 'جارٍ التنفيذ…' : confirmLabel}</Button>
          <Button variant="secondary" onClick={close} disabled={pending}>{cancelLabel}</Button>
        </div>
      </div>
    </dialog>
  </>;
}
