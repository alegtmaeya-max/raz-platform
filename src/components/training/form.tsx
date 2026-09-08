'use client';

import { createContext, useActionState, useContext, useEffect, useId, useReducer } from 'react';
import { useRouter } from 'next/navigation';
import type { TrainingActionResult } from '@/lib/training/types';
import { useTrainingFeedback } from './frame';
import { createTrainingDraft, trainingDraftReducer, type TrainingFields } from './form-controls';

type Fields = TrainingFields;
type FormContextValue = { values: Fields; setValue: (name: string, value: string) => void; pending: boolean; prefix: string; version?: number };
const FormContext = createContext<FormContextValue | null>(null);
type TrainingAction = (previous: TrainingActionResult, form: FormData) => Promise<TrainingActionResult>;

export function TrainingForm({ action, defaults, children, submitLabel = 'حفظ التغييرات', resetOnSuccess = false, createHref, onSuccess, recordVersion, submitTone = 'primary', submitDisabled = false }: {
  action: TrainingAction; defaults: Fields; children: React.ReactNode; submitLabel?: string; resetOnSuccess?: boolean; createHref?: string;
  onSuccess?: (result: TrainingActionResult) => void; recordVersion?: number; submitTone?: 'primary' | 'secondary' | 'danger'; submitDisabled?: boolean;
}) {
  const [draft, dispatch] = useReducer(trainingDraftReducer, { defaults, recordVersion }, (initial) => createTrainingDraft(initial.defaults, initial.recordVersion));
  const defaultsKey = JSON.stringify(defaults);
  const prefix = useId();
  const router = useRouter();
  const feedback = useTrainingFeedback();
  useEffect(() => {
    dispatch({ type: 'refresh', defaults: JSON.parse(defaultsKey) as Fields, version: recordVersion });
  }, [defaultsKey, recordVersion, draft.dirty]);
  const [state, formAction, pending] = useActionState(async (previous: TrainingActionResult, form: FormData) => {
    const result = await action(previous, form);
    if (result.message) {
      feedback(result.message);
      dispatch({ type: 'saved', defaults, reset: resetOnSuccess, sourceVersion: recordVersion, savedVersion: result.version });
      onSuccess?.(result);
      if (createHref && result.id) router.push(`${createHref}/${result.id}`);
      router.refresh();
    }
    return result;
  }, {});
  return <FormContext.Provider value={{ values: draft.values, pending, prefix, version: draft.version, setValue: (name, value) => dispatch({ type: 'edit', name, value }) }}>
    <form action={formAction} className="training-form" aria-busy={pending} onInvalidCapture={(event) => {
      // Optional settings stay collapsed until needed, including invalid input.
      const details = (event.target as HTMLElement).closest('details');
      if (details) details.open = true;
    }}>
      <fieldset disabled={pending}>{children}</fieldset>
      <div className="training-form-footer"><button className={`button${submitTone !== 'primary' ? ` training-button-${submitTone}` : ''}`} type="submit" disabled={pending || submitDisabled}>{pending ? 'جارٍ التنفيذ…' : submitLabel}</button>
        <div role="status" aria-live="polite" aria-atomic="true">{state.error && <p className="form-error">{state.error}</p>}{state.message && <p className="training-success">{state.message}</p>}</div></div>
    </form>
  </FormContext.Provider>;
}

function useField(name: string) {
  const form = useContext(FormContext);
  if (!form) throw new Error('Training fields require a TrainingForm');
  return { id: `${form.prefix}-${name}`, value: form.values[name] ?? '', set: (value: string) => form.setValue(name, value) };
}

export function HiddenField({ name, value }: { name: string; value: string | number }) {
  const form = useContext(FormContext);
  return <input type="hidden" name={name} value={name === 'expected_version' && form?.version !== undefined ? form.version : value} />;
}

export function TextField({ name, label, hint, multiline = false, wide = false, ...inputProps }: {
  name: string; label: string; hint?: string; multiline?: boolean; wide?: boolean; required?: boolean; minLength?: number; maxLength?: number; type?: string;
  min?: string | number; max?: string | number; step?: string | number; placeholder?: string; dir?: 'ltr' | 'rtl' | 'auto'; pattern?: string; inputMode?: 'text' | 'decimal' | 'numeric' | 'url'; readOnly?: boolean; autoFocus?: boolean;
}) {
  const field = useField(name);
  const common = { id: field.id, name, value: field.value, 'aria-describedby': hint ? `${field.id}-hint` : undefined };
  return <div className={`training-field${wide ? ' training-field-wide' : ''}`}><label htmlFor={field.id}>{label}</label>
    {multiline ? <textarea {...common} required={inputProps.required} minLength={inputProps.minLength} maxLength={inputProps.maxLength} placeholder={inputProps.placeholder} dir={inputProps.dir} readOnly={inputProps.readOnly} autoFocus={inputProps.autoFocus} onChange={(event) => field.set(event.target.value)} rows={4} />
      : <input {...common} {...inputProps} onChange={(event) => field.set(event.target.value)} />}
    {hint && <p className="hint" id={`${field.id}-hint`}>{hint}</p>}
  </div>;
}

export function SelectField({ name, label, children, hint, required = false, wide = false, disabled = false }: { name: string; label: string; children: React.ReactNode; hint?: string; required?: boolean; wide?: boolean; disabled?: boolean }) {
  const field = useField(name);
  return <div className={`training-field${wide ? ' training-field-wide' : ''}`}><label htmlFor={field.id}>{label}</label><select id={field.id} name={name} value={field.value} onChange={(event) => field.set(event.target.value)} required={required} disabled={disabled} aria-describedby={hint ? `${field.id}-hint` : undefined}>{children}</select>{disabled && <input type="hidden" name={name} value={field.value} />}{hint && <p className="hint" id={`${field.id}-hint`}>{hint}</p>}</div>;
}
