'use client';
import { useRef, useState, useTransition, type FormEvent, type ReactNode } from 'react';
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

export type ConfirmCopy = { title: string; lead: string; effects?: string[]; confirmLabel: string; tone?: 'danger' | 'primary' };

/** «سيُوقف الحساب... هل تريد المتابعة؟» -> the sentence without the trailing question, because the dialog's buttons are the question. */
export function leadFromMessage(message: string): string {
  return message.replace(/\s*هل تريد[^؟]*؟\s*$/, '').trim() || message;
}

/**
 * Confirmation for a form that submits normally (server action, or a client onSubmit). Call `guard(event, copy)` first in onSubmit:
 * when it returns true the submit was stopped and the pop-up is open; «تأكيد» then submits the same form again with the same
 * submit button, and that second submit passes straight through. Render `dialog` inside the form, outside any <fieldset>.
 * Pass `null` as copy when nothing needs confirming. `ask(copy, run)` is the same pop-up for a plain click.
 */
export function useSubmitConfirmation() {
  const ref = useRef<HTMLDialogElement>(null);
  const target = useRef<{ form: HTMLFormElement; submitter: HTMLElement | null } | null>(null);
  const onYes = useRef<(() => void) | null>(null);
  const passThrough = useRef(false);
  const [copy, setCopy] = useState<ConfirmCopy | null>(null);
  const id = useRef(`confirm-${Math.random().toString(36).slice(2, 9)}`).current;
  const guard = (event: FormEvent<HTMLFormElement>, next: ConfirmCopy | null): boolean => {
    if (passThrough.current) { passThrough.current = false; return false; }
    if (!next) return false;
    event.preventDefault();
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    onYes.current = null;
    target.current = { form: event.currentTarget, submitter: submitter instanceof HTMLElement ? submitter : null };
    setCopy(next);
    ref.current?.showModal();
    return true;
  };
  const close = () => ref.current?.close();
  /** For a click that is not a form submit (for example discarding edits): the pop-up opens, and `run` happens only on «تأكيد». */
  const ask = (next: ConfirmCopy, run: () => void) => {
    onYes.current = run; target.current = null;
    setCopy(next);
    ref.current?.showModal();
  };
  const confirm = () => {
    const run = onYes.current, pending = target.current;
    close();
    if (run) { onYes.current = null; run(); return; }
    if (!pending) return;
    passThrough.current = true;
    pending.form.requestSubmit(pending.submitter as HTMLButtonElement | HTMLInputElement | null);
    // If the form refused to submit (a validation message), do not leave the pass-through armed for the next, unconfirmed submit.
    queueMicrotask(() => { passThrough.current = false; });
  };
  const dialog = <dialog ref={ref} className="ui-dialog" role="alertdialog" aria-labelledby={`${id}-title`} aria-describedby={`${id}-lead`}>
    <div className="ui-dialog-body">
      <h2 id={`${id}-title`}>{copy?.title}</h2>
      <p id={`${id}-lead`}>{copy?.lead}</p>
      {copy?.effects?.map((text) => <p key={text}>{text}</p>)}
      <div className="ui-dialog-actions">
        <Button variant={copy?.tone === 'primary' ? 'primary' : 'danger'} onClick={confirm}>{copy?.confirmLabel}</Button>
        <Button variant="secondary" onClick={close}>تراجع</Button>
      </div>
    </div>
  </dialog>;
  return { guard, ask, dialog };
}
