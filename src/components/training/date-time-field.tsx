'use client';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { describedBy, FieldMark, FieldMessages, useField } from './form';
import { addMinutes, followEnd, formatInstantArabic, localToInstant, nowMakkahLine, pastTimeNote, STEP_MINUTES } from '@/lib/training/schedule-rules';

/** The current time, refreshed every 30 seconds, so a time that passes while the form is open is flagged without a reload. */
export function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(timer); }, []);
  return now;
}
/** «الوقت الآن بتوقيت مكة: الأربعاء 2:29 م», so the person can compare any chosen time with the clock the platform uses. */
export function MakkahNow() {
  const now = useNow();
  return <p className="training-now-line training-field-wide" role="status">{nowMakkahLine(now)}</p>;
}

const TIMES = Array.from({ length: (24 * 60) / STEP_MINUTES }, (_, index) => {
  const minutes = index * STEP_MINUTES;
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
});
const timeLabel = (time: string) => {
  const [hours, minutes] = time.split(':').map(Number) as [number, number];
  const hour12 = hours % 12 === 0 ? 12 : hours % 12;
  return `${hour12}:${String(minutes).padStart(2, '0')} ${hours < 12 ? 'ص' : 'م'}`;
};

type InputProps = {
  id: string; name: string; label: string; value: string; onChange: (next: string) => void; onBlur?: () => void; required: boolean; readOnly?: boolean;
  min?: string; max?: string; invalid?: boolean; describedBy?: string; wide?: boolean; children?: React.ReactNode;
};
/** The shared look and behaviour: a date, a time in 15-minute steps, and an Arabic readout in Makkah time. The posted value is «YYYY-MM-DDTHH:mm». */
export function DateTimeInput({ id, name, label, value, onChange, onBlur, required, readOnly = false, min, max, invalid, describedBy: described, wide, children }: InputProps) {
  const [date = '', time = ''] = value.split('T');
  const now = useNow();
  const instant = localToInstant(value);
  const readout = useMemo(() => (instant === null ? '' : formatInstantArabic(instant, true)), [instant]);
  const past = instant !== null && !readOnly ? pastTimeNote(value, now) : '';
  const times = time && !TIMES.includes(time) ? [...TIMES, time].sort() : TIMES;
  const change = (nextDate: string, nextTime: string) => onChange(nextDate ? `${nextDate}T${nextTime || '09:00'}` : '');
  const dateId = `${id}-date`, timeId = `${id}-time`;
  return <div className={`training-field${wide ? ' training-field-wide' : ''}`} role="group" aria-labelledby={`${id}-label`}>
    <label id={`${id}-label`} htmlFor={dateId}>{label}<FieldMark required={required} readOnly={readOnly} /></label>
    <input type="hidden" name={name} value={value} />
    <div className="training-datetime">
      <input id={dateId} type="date" lang="en-ZA" value={date} min={min?.slice(0, 10)} max={max?.slice(0, 10)} required={required} disabled={readOnly} dir="ltr" aria-label={`${label} — التاريخ`}
        aria-invalid={invalid ? true : undefined} aria-describedby={described} onBlur={onBlur} onChange={(event) => change(event.target.value, time)} />
      <select id={timeId} value={time} required={required} disabled={readOnly || !date} aria-label={`${label} — الوقت`} aria-invalid={invalid ? true : undefined}
        aria-describedby={described} onBlur={onBlur} onChange={(event) => change(date, event.target.value)}>
        {!time && <option value="">الوقت</option>}
        {times.map((option) => <option key={option} value={option}>{timeLabel(option)}</option>)}
      </select>
    </div>
    {readout && <p className="training-datetime-readout" aria-live="polite">{readout} (بتوقيت مكة)</p>}
    {past && <p className="training-datetime-past" role="status">{past}</p>}
    {children}
  </div>;
}

/** Date and time inside a TrainingForm: value, validation message and required mark come from the form. */
export function DateTimeField({ name, label, hint, required = false, readOnly = false, wide = false, onValueChange }: {
  name: string; label: string; hint?: string; required?: boolean; readOnly?: boolean; wide?: boolean; onValueChange?: (next: string, previous: string) => void;
}) {
  const field = useField(name);
  return <DateTimeInput id={field.id} name={name} label={label} value={field.value} required={Boolean(field.bounds.required ?? required)} readOnly={readOnly} wide={wide}
    min={typeof field.bounds.min === 'string' ? field.bounds.min : undefined} max={typeof field.bounds.max === 'string' ? field.bounds.max : undefined}
    invalid={Boolean(field.error)} describedBy={describedBy(field, hint)} onBlur={field.blur}
    onChange={(next) => { onValueChange?.(next, field.value); field.set(next); }}>
    <FieldMessages field={field} hint={hint} />
  </DateTimeInput>;
}

/**
 * A start/end pair for the plain forms (assignment, feedback, assessment, material): the end defaults to the start plus a duration,
 * follows the start by the same duration until it is set by hand, and never leaves the user guessing what the time means.
 */
export function WindowFields({ startName, endName, startLabel, endLabel, startDefault, endDefault, endRequired = true, endHint }: {
  startName: string; endName: string; startLabel: string; endLabel: string; startDefault: string; endDefault: string; endRequired?: boolean; endHint?: string;
}) {
  const [start, setStart] = useState(startDefault);
  const [end, setEnd] = useState(endDefault);
  const byHand = useRef(false);
  const problem = start && end && (localToInstant(end) ?? 0) <= (localToInstant(start) ?? 0) ? 'النهاية يجب أن تكون بعد البداية.' : '';
  const base = useId();
  return <>
    <DateTimeInput id={`${base}-s`} name={startName} label={startLabel} value={start} required onChange={(next) => {
      if (next && start && end) setEnd(followEnd(start, next, end, byHand.current) || addMinutes(next, 60));
      else if (next && !end && endRequired) setEnd(addMinutes(next, 60));
      setStart(next);
    }} />
    <DateTimeInput id={`${base}-e`} name={endName} label={endLabel} value={end} required={endRequired} invalid={Boolean(problem)} describedBy={problem ? `${base}-e-error` : undefined}
      onChange={(next) => { byHand.current = true; setEnd(next); }}>
      {endHint && <p className="hint">{endHint}</p>}
      {problem && <p className="training-field-error" id={`${base}-e-error`}>{problem}</p>}
    </DateTimeInput>
  </>;
}
