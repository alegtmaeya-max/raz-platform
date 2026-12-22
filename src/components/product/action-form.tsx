'use client';
import { useActionState, useRef } from 'react';
import type { ReactNode } from 'react';
import type { ProductResult } from '@/lib/product/types';
import { useSubmitConfirmation, type ConfirmCopy } from '@/components/ui/confirm-dialog';

export function ActionForm({ action, children, label, confirm }: {
  action: (previous: ProductResult, form: FormData) => Promise<ProductResult>;
  children: ReactNode; label: string;
  /** When set, the submit asks first in a pop-up that says what will happen; nothing runs before «تأكيد». */
  confirm?: ConfirmCopy;
}) {
  const confirmation = useSubmitConfirmation();
  const preserveFields = useRef(false);
  const [state, submit, pending] = useActionState(async (previous: ProductResult, form: FormData) => {
    const result = await action(previous, form);
    // React resets uncontrolled forms after resolved actions, including a returned
    // validation error. Keep the user's answers and long text when saving fails.
    preserveFields.current = Boolean(result.error) || form.get('operation') === 'draft';
    return result;
  }, {});
  return <form action={submit} className="product-form" aria-busy={pending} onSubmit={event => { confirmation.guard(event, confirm ?? null); }} onReset={event => { if (preserveFields.current) event.preventDefault(); }}>
    <fieldset disabled={pending}>{children}<button className="button" type="submit">{pending ? 'جارٍ تنفيذ الطلب…' : label}</button></fieldset>
    {confirm && confirmation.dialog}
    {state.error && <p role="alert" className="product-error">{state.error}</p>}
    {state.message && <p role="status">{state.message}</p>}
  </form>;
}
