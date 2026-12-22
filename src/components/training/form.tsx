'use client';

import { createContext, useActionState, useContext, useEffect, useId, useReducer, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { TrainingActionResult } from '@/lib/training/types';
import { validateTrainingInput, type TrainingInputContext, type TrainingInputValidation } from '@/lib/training/input-validation';
import { leadFromMessage, useSubmitConfirmation } from '@/components/ui/confirm-dialog';
import { useTrainingFeedback, useTrainingDrafts } from './frame';
import { createTrainingDraft, isTrainingSubmitBlocked, TRAINING_DRAFT_DISCARDED_MESSAGE, trainingDraftReducer, trainingFieldsDiffer, type TrainingFields } from './form-controls';

type Fields = TrainingFields;
type FormContextValue = {
  values: Fields; setValue: (name: string, value: string) => void; touch: (name: string) => void;
  visible: (name: string) => boolean; validation: TrainingInputValidation; pending: boolean; prefix: string; version?: number;
};
const FormContext = createContext<FormContextValue | null>(null);
type TrainingAction = (previous: TrainingActionResult, form: FormData) => Promise<TrainingActionResult>;
const EMPTY_VALIDATION: TrainingInputValidation = { errors: {}, warnings: {}, bounds: {} };

function revealField(form: HTMLFormElement, name: string) {
  const field = form.elements.namedItem(name);
  if (!(field instanceof HTMLElement)) return;
  let parent: HTMLElement | null = field.parentElement;
  while (parent) { if (parent instanceof HTMLDetailsElement) parent.open = true; parent = parent.parentElement; }
  field.focus();
}

function focusValidationSummary(form: HTMLFormElement, id: string) {
  const summary = document.getElementById(id);
  if (!(summary instanceof HTMLElement) || !form.contains(summary)) return;
  summary.focus();
}

export function TrainingForm({ action, defaults, children, submitLabel = 'حفظ التغييرات', resetOnSuccess = false, createHref, onSuccess, recordVersion, submitTone = 'primary', submitDisabled = false, requiredNote = false, validationContext, requiredFields, blockWhenDirty = false, validationPresentation = 'fields', confirmationMessage }: {
  action: TrainingAction; defaults: Fields; children: React.ReactNode; submitLabel?: string; resetOnSuccess?: boolean; createHref?: string;
  onSuccess?: (result: TrainingActionResult) => void; recordVersion?: number; submitTone?: 'primary' | 'secondary' | 'danger'; submitDisabled?: boolean; requiredNote?: boolean;
  validationContext?: TrainingInputContext; requiredFields?: Record<string, string>; blockWhenDirty?: boolean; validationPresentation?: 'fields' | 'action'; confirmationMessage?: string | ((form: FormData) => string | undefined);
}) {
  const [draft, dispatch] = useReducer(trainingDraftReducer, { defaults, recordVersion }, (initial) => createTrainingDraft(initial.defaults, initial.recordVersion));
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [attempted, setAttempted] = useState(false);
  const [clock, setClock] = useState<number | null>(null);
  const [submittedValues, setSubmittedValues] = useState<string | null>(null);
  const defaultsKey = JSON.stringify(defaults);
  const valuesKey = JSON.stringify(draft.values);
  const prefix = useId();
  const validationId = `${prefix}-validation`;
  const router = useRouter();
  const feedback = useTrainingFeedback();
  const { guard, ask, dialog } = useSubmitConfirmation();
  const { hasUnsavedExcept, setDraftDirty } = useTrainingDrafts();
  const blockedByDraft = blockWhenDirty && hasUnsavedExcept(prefix);
  useEffect(() => {
    setDraftDirty(prefix, draft.dirty);
    return () => setDraftDirty(prefix, false);
  }, [prefix, draft.dirty, setDraftDirty]);
  const timedValidation = Boolean(validationContext);
  useEffect(() => {
    if (!timedValidation) return;
    setClock(Date.now());
    const timer = setInterval(() => setClock(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, [timedValidation]);
  useEffect(() => {
    dispatch({ type: 'refresh', defaults: JSON.parse(defaultsKey) as Fields, version: recordVersion });
  }, [defaultsKey, recordVersion, draft.dirty]);
  const validate = (now: number | null): TrainingInputValidation => {
    const result = validationContext && now !== null ? validateTrainingInput(draft.values, validationContext, now) : { ...EMPTY_VALIDATION, errors: {}, bounds: {} };
    for (const [name, message] of Object.entries(requiredFields ?? {})) {
      result.bounds[name] = { required: true };
      if (!draft.values[name]?.trim()) result.errors[name] = message;
    }
    return result;
  };
  const validation = validate(clock);
  const errorEntries = Object.entries(validation.errors);
  const visible = (name: string) => attempted || Boolean(touched[name]) || Boolean(draft.values[name]?.trim());
  const visibleErrors = errorEntries.filter(([name]) => visible(name));
  const touch = (name: string) => setTouched(previous => previous[name] ? previous : { ...previous, [name]: true });
  const [state, formAction, pending] = useActionState(async (previous: TrainingActionResult, form: FormData) => {
    if (blockWhenDirty && hasUnsavedExcept(prefix)) return { error: 'احفظ التعديلات أو تراجع عنها قبل تنفيذ هذا الإجراء.' };
    setSubmittedValues(valuesKey);
    const result = await action(previous, form);
    if (result.message) {
      setDraftDirty(prefix, false);
      feedback(result.message);
      dispatch({ type: 'saved', defaults, reset: resetOnSuccess, sourceVersion: recordVersion, savedVersion: result.version });
      setTouched({});
      setAttempted(false);
      onSuccess?.(result);
      if (createHref && result.id) router.push(`${createHref}/${result.id}`);
      router.refresh();
    }
    return result;
  }, {});
  const submitBlocked = isTrainingSubmitBlocked(pending, submitDisabled, blockedByDraft);
  return <FormContext.Provider value={{ values: draft.values, pending, prefix, validation, visible, touch, version: draft.version, setValue: (name, value) => {
    touch(name);
    setDraftDirty(prefix, trainingFieldsDiffer({ ...draft.values, [name]: value }, draft.baseline));
    dispatch({ type: 'edit', name, value });
  } }}>
    <form action={formAction} className="training-form" data-training-dirty={draft.dirty ? "true" : undefined} aria-busy={pending} onSubmit={(event) => {
      if (blockedByDraft) { event.preventDefault(); return; }
      const currentErrors = validate(Date.now()).errors;
      const first = Object.keys(currentErrors)[0];
      if (first) {
        event.preventDefault();
        setAttempted(true);
        setClock(Date.now());
        const form = event.currentTarget;
        if (validationPresentation === 'fields') revealField(form, first);
        else requestAnimationFrame(() => focusValidationSummary(form, validationId));
        return;
      }
      const confirmation = typeof confirmationMessage === 'function' ? confirmationMessage(new FormData(event.currentTarget)) : confirmationMessage;
      if (confirmation) guard(event, { title: `${submitLabel}؟`, lead: leadFromMessage(confirmation), confirmLabel: submitLabel, tone: submitTone === 'danger' ? 'danger' : 'primary' });
    }} onInvalidCapture={(event) => {
      const field = event.target;
      if (!(field instanceof HTMLInputElement || field instanceof HTMLSelectElement || field instanceof HTMLTextAreaElement)) return;
      touch(field.name);
      if (event.currentTarget.querySelector(':invalid') === field) revealField(event.currentTarget, field.name);
    }}>
      {draft.dirty && <div className="training-draft-status"><span>تعديلات غير محفوظة</span><button type="button" className="text-button" disabled={pending} onClick={() => ask({ title: 'التراجع عن التعديلات؟', lead: 'ستُفقد التعديلات غير المحفوظة في هذا النموذج ويعود إلى آخر نسخة محفوظة.', confirmLabel: 'تراجع عن التعديلات' }, () => {
        dispatch({ type: 'discard', defaults, version: recordVersion });
        setDraftDirty(prefix, false); setTouched({}); setAttempted(false); setSubmittedValues(null); feedback(TRAINING_DRAFT_DISCARDED_MESSAGE); router.refresh();
      })}>التراجع عن التعديلات</button></div>}
      <fieldset disabled={pending}>{requiredNote && <RequiredNote />}{children}</fieldset>
      {blockedByDraft && <p className="training-field-warning" id={`${prefix}-draft-blocker`}>احفظ التعديلات أو تراجع عنها لإتاحة هذا الإجراء.</p>}
      {errorEntries.length > 0 && <div className="training-validation-summary" id={validationId} tabIndex={validationPresentation === 'action' ? -1 : undefined}>
        {validationPresentation === 'action' ? errorEntries.map(([name, message]) => <p key={name}>{message}</p>) : <>
          <p>{visibleErrors.length ? 'صحّح الحقول الموضحة قبل الحفظ:' : 'أكمل الحقول المطلوبة لتتمكن من الحفظ.'}</p>
          {visibleErrors.length > 0 && <ul>{visibleErrors.map(([name, message]) => <li key={name}><button type="button" onClick={(event) => { const form = event.currentTarget.form; if (form) revealField(form, name); }}>{message}</button></li>)}</ul>}
        </>}
      </div>}
      <div className="training-form-footer"><button className={`button${submitTone !== 'primary' ? ` training-button-${submitTone}` : ''}`} type="submit" disabled={submitBlocked} aria-describedby={[errorEntries.length ? validationId : '', blockedByDraft ? `${prefix}-draft-blocker` : ''].filter(Boolean).join(' ') || undefined}>{pending ? 'جارٍ التنفيذ…' : submitLabel}</button>
        <div role="status" aria-live="polite" aria-atomic="true">{submittedValues === valuesKey && state.error && <p className="form-error">{state.error}</p>}{submittedValues === valuesKey && state.message && <p className="training-success">{state.message}</p>}</div></div>
      {dialog}
    </form>
  </FormContext.Provider>;
}

export function useField(name: string) {
  const form = useContext(FormContext);
  if (!form) throw new Error('Training fields require a TrainingForm');
  return {
    id: `${form.prefix}-${name}`, value: form.values[name] ?? '', set: (value: string) => form.setValue(name, value),
    blur: () => form.touch(name), error: form.visible(name) ? form.validation.errors[name] : undefined,
    warning: form.validation.warnings[name], bounds: form.validation.bounds[name] ?? {},
  };
}
/** Read and write other fields of the surrounding TrainingForm (used by date fields that move each other). */
export function useTrainingFormApi() {
  const form = useContext(FormContext);
  if (!form) throw new Error('Training fields require a TrainingForm');
  return { values: form.values, setValue: form.setValue };
}
export function FieldMessages({ field, hint }: { field: ReturnType<typeof useField>; hint?: string }) {
  return <>{hint && <p className="hint" id={`${field.id}-hint`}>{hint}</p>}<div className="training-field-feedback" aria-live="polite" aria-atomic="true">
    {field.error && <p className="training-field-error" id={`${field.id}-error`}>{field.error}</p>}
    {field.warning && <p className="training-field-warning" id={`${field.id}-warning`}>{field.warning}</p>}
  </div></>;
}
export function describedBy(field: ReturnType<typeof useField>, hint?: string) {
  return [hint && `${field.id}-hint`, field.error && `${field.id}-error`, field.warning && `${field.id}-warning`].filter(Boolean).join(' ') || undefined;
}

/** One labelling rule for every form: required = red *, optional = «(اختياري)», nothing on read-only fields. */
export function FieldMark({ required, readOnly = false, publishRequired = false }: { required: boolean; readOnly?: boolean; publishRequired?: boolean }) {
  if (readOnly) return null;
  // A field a draft may leave empty but the published page needs is neither «optional» nor a plain required field: say exactly that.
  if (!required && publishRequired) return <span className="training-publish-required"> (مطلوب قبل النشر)</span>;
  return required
    ? <><span className="training-required" aria-hidden="true"> *</span><span className="training-sr-only"> (إلزامي)</span></>
    : <span className="training-optional"> (اختياري)</span>;
}
export function RequiredNote() {
  return <p className="training-required-note"><span className="training-required" aria-hidden="true">*</span> الحقول المعلّمة بـ * إلزامية.</p>;
}

export function HiddenField({ name, value }: { name: string; value: string | number }) {
  const form = useContext(FormContext);
  return <input type="hidden" name={name} value={name === 'expected_version' && form?.version !== undefined ? form.version : value} />;
}

export function TextField({ name, label, hint, multiline = false, wide = false, publishRequired = false, ...inputProps }: {
  name: string; label: string; hint?: string; multiline?: boolean; wide?: boolean; publishRequired?: boolean; required?: boolean; minLength?: number; maxLength?: number; type?: string;
  min?: string | number; max?: string | number; step?: string | number; placeholder?: string; dir?: 'ltr' | 'rtl' | 'auto'; pattern?: string; inputMode?: 'text' | 'decimal' | 'numeric' | 'url'; readOnly?: boolean; autoFocus?: boolean;
}) {
  const field = useField(name);
  const common = { id: field.id, name, value: field.value, onBlur: field.blur, 'aria-invalid': field.error ? true : undefined, 'aria-describedby': describedBy(field, hint) };
  return <div className={`training-field${wide ? ' training-field-wide' : ''}`}><label htmlFor={field.id}>{label}<FieldMark required={Boolean(field.bounds.required ?? inputProps.required)} readOnly={inputProps.readOnly} publishRequired={publishRequired} /></label>
    {multiline ? <textarea {...common} required={field.bounds.required ?? inputProps.required} minLength={inputProps.minLength} maxLength={inputProps.maxLength} placeholder={inputProps.placeholder} dir={inputProps.dir} readOnly={inputProps.readOnly} autoFocus={inputProps.autoFocus} onChange={(event) => field.set(event.target.value)} rows={4} />
      : <input {...common} {...inputProps} {...field.bounds} onChange={(event) => field.set(event.target.value)} />}
    <FieldMessages field={field} hint={hint} />
  </div>;
}

export function SelectField({ name, label, children, hint, required = false, wide = false, disabled = false, publishRequired = false }: { name: string; label: string; children: React.ReactNode; hint?: string; required?: boolean; wide?: boolean; disabled?: boolean; publishRequired?: boolean }) {
  const field = useField(name);
  return <div className={`training-field${wide ? ' training-field-wide' : ''}`}><label htmlFor={field.id}>{label}<FieldMark required={Boolean(field.bounds.required ?? required)} readOnly={disabled} publishRequired={publishRequired} /></label><select id={field.id} name={name} value={field.value} onChange={(event) => field.set(event.target.value)} onBlur={field.blur} required={field.bounds.required ?? required} disabled={disabled} aria-invalid={field.error ? true : undefined} aria-describedby={describedBy(field, hint)}>{children}</select>{disabled && <input type="hidden" name={name} value={field.value} />}<FieldMessages field={field} hint={hint} /></div>;
}
