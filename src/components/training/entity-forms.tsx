'use client';

import { useRef, useState } from 'react';
import { count } from '@/lib/format/plural';
import { saveTraining, transitionTraining, assignTrainer, publishTrainingOffering } from '@/lib/training/actions';
import { toMakkahInput } from '@/lib/training/validation';
import type { TrainingInputContext } from '@/lib/training/input-validation';
import type { TrainingActionResult, TrainingCategory, TrainingTrainer, TrainingCourse, TrainingOffering, TrainingSession } from '@/lib/training/types';
import { HiddenField, SelectField, TextField, TrainingForm, useTrainingFormApi } from './form';
import { DateTimeField, MakkahNow } from './date-time-field';
import { addMinutes, DEFAULT_SESSION_MINUTES, followEnd, formatInstantArabic, localToInstant, plausibleLocal } from '@/lib/training/schedule-rules';
import { publishedCourseChangeConfirmation } from './form-controls';
import { formatDateTime } from '@/lib/format/locale';

type SuccessHandler = { onSuccess?: (result: TrainingActionResult) => void };
type AssignmentValidationData = Pick<TrainingInputContext, 'sessions' | 'trainers' | 'assignments' | 'offerings' | 'trainerAccounts'>;
function sessionRange(offering: TrainingOffering) {
  const format = (date: string) => formatDateTime(date);
  return `من ${format(offering.starts_at)} إلى ${format(offering.ends_at)} — بتوقيت مكة.`;
}
function EntityIdentity({ entity, item }: { entity: string; item?: { id: string; version: number } }) {
  return <><HiddenField name="entity" value={entity} /><HiddenField name="id" value={item?.id ?? ''} /><HiddenField name="expected_version" value={item?.version ?? 0} /></>;
}
function DateSources({ item }: { item?: TrainingOffering | TrainingSession }) {
  if (!item) return null;
  return <>{(['starts_at', 'ends_at', 'registration_opens_at', 'registration_closes_at'] as const).filter(key => key in item).map(key =>
    <HiddenField key={key} name={`original_${key}`} value={Reflect.get(item, key) as string} />)}</>;
}
function ActiveField({ label = 'الحالة' }: { label?: string }) {
  return <SelectField name="active" label={label} required><option value="true">مفعّل</option><option value="false">غير مفعّل</option></SelectField>;
}
function FormSection({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return <section className="training-form-section"><header><h3>{title}</h3>{hint && <p>{hint}</p>}</header><div className="training-form-grid">{children}</div></section>;
}
/** The offering's four dates. The end follows the start by the same duration (until set by hand); registration closes with the offering start by default. */
function OfferingDates({ item, locked, activeSessions }: { item?: TrainingOffering; locked: boolean; activeSessions: number }) {
  const { values, setValue } = useTrainingFormApi();
  const endEditedByHand = useRef(Boolean(item));
  const originalStart = toMakkahInput(item?.starts_at ?? '');
  const startMoved = Boolean(item) && !locked && values.starts_at !== originalStart && Boolean(values.starts_at);
  const onStart = (next: string, previous: string) => {
    // A half-typed year (0001, 0020, 0209) is not a date anyone means: it must not move the end. The closing date is never copied here: it is derived from the start on save.
    if (!next || !plausibleLocal(next)) return;
    if (!values.ends_at || !plausibleLocal(values.ends_at)) setValue('ends_at', addMinutes(next, DEFAULT_SESSION_MINUTES));
    else if (previous) setValue('ends_at', followEnd(previous, next, values.ends_at, endEditedByHand.current));
  };
  return <>
    {locked && <p className="notice" role="status">المواعيد مقفلة لأن في الدفعة {count(Number(item?.occupied_seats ?? 0), 'learner')} مسجّلين. يمكنك تعديل فترة التسجيل والمقاعد.</p>}
    <MakkahNow />
    <DateTimeField name="starts_at" label="بداية الدفعة" required readOnly={locked} onValueChange={onStart} />
    <DateTimeField name="ends_at" label="نهاية الدفعة" required readOnly={locked} onValueChange={() => { endEditedByHand.current = true; }} />
    {startMoved && activeSessions > 0 && <fieldset className="training-choice training-field-wide"><legend>للدفعة {count(activeSessions, 'session')} قائمة، فماذا نفعل بها؟</legend>
      <label><input type="radio" name="session_mode" value="shift" checked={values.session_mode !== 'manual'} onChange={() => setValue('session_mode', 'shift')} /> انقل الجلسات بنفس الفارق الزمني</label>
      <label><input type="radio" name="session_mode" value="manual" checked={values.session_mode === 'manual'} onChange={() => setValue('session_mode', 'manual')} /> سأعدّل الجلسات يدويًا</label>
    </fieldset>}
  </>;
}

/** A checkbox whose value is posted as «true»/«false» and also lives in the form state, so validation and the server read the same answer. */
function ChoiceBox({ name, label, hint, disabled = false }: { name: string; label: string; hint?: string; disabled?: boolean }) {
  const { values, setValue } = useTrainingFormApi();
  return <div className="training-field training-field-wide training-checkbox">
    <HiddenField name={name} value={values[name] === 'true' ? 'true' : 'false'} />
    <label><input type="checkbox" checked={values[name] === 'true'} disabled={disabled} onChange={(event) => setValue(name, event.target.checked ? 'true' : 'false')} /> {label}</label>
    {hint && <p className="hint">{hint}</p>}
  </div>;
}
/**
 * The registration window. By default registration opens when the offering is saved and closes when the batch starts: both dates are then derived
 * (shown, never typed), so the closing time cannot drift from the start. Unchecking a box reveals its own date field.
 */
function RegistrationWindow({ item }: { item?: TrainingOffering }) {
  const { values } = useTrainingFormApi();
  const closeAtStart = values.close_at_start === 'true';
  const startInstant = localToInstant(values.starts_at);
  return <>
    {!item && <ChoiceBox name="open_now" label="فتح التسجيل فور الحفظ" />}
    {(item || values.open_now !== 'true') && <DateTimeField name="registration_opens_at" label="فتح التسجيل" required={Boolean(item)} />}
    <ChoiceBox name="close_at_start" label="إغلاق التسجيل عند بداية الدفعة" hint={closeAtStart ? undefined : 'أُلغي الإغلاق التلقائي: حدّد موعد الإغلاق بنفسك، على ألا يتجاوز بداية الدفعة.'} />
    {closeAtStart
      ? <p className="training-field-wide training-derived" role="status">{startInstant === null ? 'يُغلق التسجيل عند بداية الدفعة بعد اختيار موعد البداية.' : `يُغلق التسجيل: ${formatInstantArabic(startInstant, true)} (بتوقيت مكة)، وهو بداية الدفعة.`}</p>
      : <DateTimeField name="registration_closes_at" label="إغلاق التسجيل" required hint="عند بداية الدورة أو قبلها." />}
  </>;
}

/** A session's start and end: the end follows the start by the same duration (one hour for a new session) until set by hand. */
function SessionDates({ readOnly, editing }: { readOnly: boolean; editing: boolean }) {
  const { values, setValue } = useTrainingFormApi();
  const endEditedByHand = useRef(editing);
  const onStart = (next: string, previous: string) => {
    if (!next) return;
    setValue('ends_at', followEnd(previous, next, values.ends_at, endEditedByHand.current) || addMinutes(next, DEFAULT_SESSION_MINUTES));
  };
  return <>
    <DateTimeField name="starts_at" label="بداية الجلسة" required readOnly={readOnly} onValueChange={onStart} />
    <DateTimeField name="ends_at" label="نهاية الجلسة" required readOnly={readOnly} onValueChange={() => { endEditedByHand.current = true; }} />
  </>;
}

export function CategoryForm({ item, courses, onSuccess }: { item?: TrainingCategory; courses?: TrainingCourse[] } & SuccessHandler) {
  return <TrainingForm key={item?.id ?? 'new-category'} action={saveTraining} validationContext={{ entity: 'category', creating: !item, recordId: item?.id, courses }} recordVersion={item?.version ?? 0} defaults={{ name: item?.name ?? '', slug: item?.slug ?? '', description: item?.description ?? '', active: String(item?.active ?? true) }} resetOnSuccess={!item} onSuccess={onSuccess} submitLabel={item ? 'حفظ التصنيف' : 'إضافة التصنيف'} requiredNote>
    <EntityIdentity entity="category" item={item} /><div className="training-form-grid">
      <TextField name="name" label="اسم التصنيف" required minLength={2} maxLength={120} wide placeholder="مثل: القيادة والإدارة" />
    </div>
    <FormSection title="تفاصيل التصنيف">
      <TextField name="description" label="وصف التصنيف" multiline maxLength={2000} wide />
      <TextField name="slug" label="الرابط المختصر" required={Boolean(item)} maxLength={120} dir="ltr" hint={item ? 'احتفظ بالرابط الحالي ما لم ترغب في تغييره. استخدم حروفًا إنجليزية وأرقامًا وشرطات.' : 'يُنشأ تلقائيًا عند تركه فارغًا. يمكنك تخصيصه بحروف إنجليزية وأرقام وشرطات.'} />
      {item ? <ActiveField /> : <HiddenField name="active" value="true" />}
    </FormSection>
  </TrainingForm>;
}

export function CourseForm({ item, categories, onSuccess, redirectOnCreate = true }: { item?: TrainingCourse; categories: TrainingCategory[]; redirectOnCreate?: boolean } & SuccessHandler) {
  if (item?.status === 'archived') return <p className="notice">الدورة مؤرشفة ومحفوظة للقراءة. استعدها كمسودة قبل تعديل محتواها.</p>;
  return <TrainingForm key={item?.id ?? 'new-course'} action={saveTraining} validationContext={{ entity: 'course', creating: !item, courseStatus: item?.status, categories }} recordVersion={item?.version ?? 0} defaults={{ title: item?.title ?? '', slug: item?.slug ?? '', summary: item?.summary ?? '', outcomes: item?.outcomes.join('\n') ?? '', audience: item?.audience ?? '', prerequisites: item?.prerequisites ?? '', category_id: item?.category_id ?? '' }} resetOnSuccess={!item} onSuccess={onSuccess} createHref={!item && redirectOnCreate ? '/admin/training/courses' : undefined} submitLabel={item ? 'حفظ بيانات الدورة' : 'حفظ الدورة والمتابعة'} requiredNote confirmationMessage={item?.status === 'published' ? (form) => publishedCourseChangeConfirmation(item.slug, String(form.get('slug') ?? '')) : undefined}>
    <EntityIdentity entity="course" item={item} />
    <div className="training-form-grid">
      <TextField name="title" label="اسم الدورة" required minLength={3} maxLength={180} wide placeholder="اكتب اسمًا واضحًا يعرّف بالدورة" />
      <SelectField name="category_id" label="التصنيف" wide publishRequired><option value="">اختر التصنيف — يمكنك استكماله قبل النشر</option>{categories.map((category) => <option key={category.id} value={category.id}>{category.name}{category.active ? '' : ' (غير مفعّل)'}</option>)}</SelectField>
      <TextField name="summary" label="عن الدورة" required minLength={10} maxLength={2000} multiline wide placeholder="ماذا تقدّم هذه الدورة، وما فائدتها للمتدرب؟" />
      <TextField name="audience" label="لمن هذه الدورة؟" publishRequired maxLength={2000} multiline placeholder="مثل: مسؤولي الفرق والمشرفين الجدد" hint="يمكنك حفظ المسودة بدونها، لكن لا تُنشر الدورة قبل تحديد الفئة." />
      <TextField name="outcomes" label="ماذا سيتعلّم المتدرب؟" publishRequired maxLength={10000} multiline placeholder={'مهارة أو معرفة يكتسبها المتدرب\nمهارة أخرى'} hint="اكتب كل مخرج تعلّم في سطر. يلزم مخرج واحد على الأقل قبل النشر." />
    </div>
    <FormSection title="متطلبات الالتحاق والرابط">
      <TextField name="prerequisites" label="متطلبات الالتحاق" maxLength={2000} multiline wide hint="معرفة أو خبرة سابقة يحتاجها المتدرب، إن وجدت." />
      <TextField name="slug" label="رابط الدورة" required={Boolean(item)} maxLength={120} dir="ltr" wide hint={item ? 'احتفظ بالرابط الحالي لتستمر الروابط التي سبق مشاركتها في العمل. تغييره يغيّر عنوان صفحة الدورة.' : 'يُنشأ تلقائيًا. لتخصيصه، استخدم حروفًا إنجليزية وأرقامًا وشرطات، مثل leadership-skills.'} />
    </FormSection>
  </TrainingForm>;
}

/** Where the course is held: a city or hall for in-person offerings, one meeting link for online ones. Only the field that applies is shown, and it is required. */
function PlaceOrLink({ locked }: { locked: boolean }) {
  const { values } = useTrainingFormApi();
  if (values.delivery_mode === 'in_person') return <TextField name="location" label="مقر التدريب" required maxLength={500} wide readOnly={locked} placeholder="مثل: مكة المكرمة، قاعة التدريب الرئيسية" hint="اسم المدينة والقاعة أو العنوان الذي سيحضر إليه المتدرب." />;
  return <TextField name="meeting_url" label="رابط الاجتماع" required type="url" dir="ltr" maxLength={500} wide placeholder="https://zoom.us/j/..." hint="رابط واحد تستخدمه جميع جلسات الدفعة، من Zoom أو Microsoft Teams أو Google Meet. يمكنك لاحقًا تخصيص رابط مختلف لجلسة بعينها." />;
}

export function OfferingForm({ item, courseId, sessions, onSuccess, redirectOnCreate = true, nowDefault = '', meetingUrl = '', trainers }: { item?: TrainingOffering; courseId: string; sessions?: TrainingSession[]; redirectOnCreate?: boolean; nowDefault?: string; meetingUrl?: string; trainers?: TrainingTrainer[] } & SuccessHandler) {
  if (item?.status === 'archived') return <p className="notice">الدفعة مؤرشفة ومحفوظة للقراءة. لا يمكن تعديل موعدها أو إعداداتها وهي مؤرشفة.</p>;
  return <TrainingForm key={item?.id ?? 'new-offering'} action={saveTraining} validationContext={{ entity: 'offering', creating: !item, offering: item, sessions }} recordVersion={item?.version ?? 0} defaults={{ session_mode: 'shift', starts_at: toMakkahInput(item?.starts_at ?? ''), ends_at: toMakkahInput(item?.ends_at ?? ''), registration_opens_at: item ? toMakkahInput(item.registration_opens_at) : nowDefault, registration_closes_at: toMakkahInput(item?.registration_closes_at ?? ''), open_now: item ? 'false' : 'true', close_at_start: !item || Date.parse(item.registration_closes_at) === Date.parse(item.starts_at) ? 'true' : 'false', delivery_mode: item?.delivery_mode ?? 'online', location: item?.location ?? '', meeting_url: meetingUrl, trainer_id: '', price_sar: item ? (item.price_halalas / 100).toFixed(2) : '0', capacity: String(item?.capacity ?? 20), attendance_percent: String((item?.attendance_threshold_bps ?? 8000) / 100), completion_requirements: item?.completion_requirements ?? '' }} resetOnSuccess={!item} onSuccess={onSuccess} createHref={!item && redirectOnCreate ? '/admin/training/offerings' : undefined} submitLabel={item ? 'حفظ موعد الدورة وإعداداتها' : 'حفظ الموعد والمتابعة للجلسات والمدربين'} requiredNote confirmationMessage={item?.status === 'published' ? 'ستظهر التغييرات المحفوظة فورًا للمتدربين في هذه الدفعة المنشورة. هل تريد حفظها الآن؟' : item?.status === 'closed' ? 'ستتغير بيانات الدفعة التي يطّلع عليها المسجلون الحاليون رغم إغلاق التسجيل. هل تريد حفظها الآن؟' : undefined}>
    <EntityIdentity entity="offering" item={item} /><DateSources item={item} /><HiddenField name="course_id" value={courseId} />
    <FormSection title="متى وأين تُقام الدورة؟" hint="جميع المواعيد بتوقيت مكة المكرمة.">
      <OfferingDates item={item} locked={Boolean(item?.occupied_seats)} activeSessions={(sessions ?? []).filter((session) => session.active).length} />
      <SelectField name="delivery_mode" label="طريقة التدريب" required disabled={Boolean(item?.occupied_seats)}><option value="online">عن بُعد</option><option value="in_person">حضوري</option></SelectField>
      <PlaceOrLink locked={Boolean(item?.occupied_seats)} />
    </FormSection>
    <FormSection title="التسجيل والمقاعد" hint={item ? undefined : 'يفتح التسجيل فور الحفظ ويُغلق عند بداية الدورة، ويمكنك تخصيص الموعدين. لا يرى المتدرب الدفعة قبل نشرها.'}>
      <TextField name="price_sar" label="رسوم التسجيل (ر.س)" required inputMode="decimal" dir="ltr" readOnly={Boolean(item?.occupied_seats)} hint="اترك السعر صفرًا إذا كانت الدورة مجانية." />
      <TextField name="capacity" label="عدد المقاعد" type="number" required min={Math.max(1, item?.occupied_seats ?? 0)} step={1} dir="ltr" hint={item ? `المقاعد المشغولة حاليًا: ${item.occupied_seats}` : undefined} />
      <RegistrationWindow item={item} />
    </FormSection>
    {!item && trainers && <FormSection title="المدرب" hint="اختياره هنا يُسند المدرب إلى الدفعة عند الحفظ. يمكنك تركه الآن وإضافة مدرب أو أكثر من صفحة الدفعة، لكن لا تُنشر الدفعة بدون مدرب.">
      <SelectField name="trainer_id" label="مدرب الدفعة" publishRequired wide><option value="">{trainers.length ? 'اختر المدرب، أو أضفه لاحقًا' : 'لا يوجد مدربون بعد'}</option>{trainers.map((trainer) => <option value={trainer.id} key={trainer.id}>{trainer.display_name}{trainer.specialty ? ` — ${trainer.specialty}` : ''}</option>)}</SelectField>
    </FormSection>}
    <FormSection title="شروط إكمال الدورة" hint={`الحد الأدنى للحضور الافتراضي ${new Intl.NumberFormat('ar-SA-u-nu-latn').format((item?.attendance_threshold_bps ?? 8000) / 100)}%. اختياري: إن تركت الوصف فارغًا يظهر للمتدرب نص تلقائي بنسبة الحضور.`}>
      <TextField name="attendance_percent" label="الحد الأدنى للحضور (%)" type="number" min={0} max={100} step="0.01" required dir="ltr" readOnly={Boolean(item?.occupied_seats)} />
      <TextField name="completion_requirements" label="شروط إكمال الدورة (اختياري)" multiline maxLength={4000} wide readOnly={Boolean(item?.occupied_seats)} hint="اتركه فارغًا ليُكتب تلقائيًا من نسبة الحضور، أو اكتب شروطًا إضافية يطّلع عليها المتدرب." />
    </FormSection>
  </TrainingForm>;
}

export function SessionForm({ item, offering, sessions, crossTrainerSessions, onSuccess }: { item?: TrainingSession; offering: TrainingOffering; sessions?: TrainingSession[]; crossTrainerSessions?: TrainingSession[] } & SuccessHandler) {
  const scheduleLocked = offering.occupied_seats > 0;
  return <TrainingForm key={item?.id ?? 'new-session'} action={saveTraining} validationContext={{ entity: 'session', creating: !item, recordId: item?.id, session: item, offering, sessions, crossTrainerSessions }} recordVersion={item?.version ?? 0} defaults={{ title: item?.title ?? '', starts_at: item ? toMakkahInput(item.starts_at) : toMakkahInput(offering.starts_at), ends_at: item ? toMakkahInput(item.ends_at) : addMinutes(toMakkahInput(offering.starts_at), DEFAULT_SESSION_MINUTES), active: String(item?.active ?? true) }} resetOnSuccess={!item} onSuccess={onSuccess} submitLabel={item ? 'حفظ الجلسة' : 'إضافة الجلسة'} requiredNote confirmationMessage={offering.status === 'published' ? 'ستظهر بيانات الجلسة المحفوظة فورًا للمتدربين في الدفعة المنشورة. هل تريد المتابعة؟' : offering.status === 'closed' ? 'ستتغير بيانات الجلسة التي يطّلع عليها المسجلون الحاليون رغم إغلاق التسجيل. هل تريد المتابعة؟' : undefined}>
    <EntityIdentity entity="session" item={item} /><DateSources item={item} /><HiddenField name="offering_id" value={offering.id} /><p className="hint"><strong>فترة الدفعة:</strong> {sessionRange(offering)}</p><div className="training-form-grid">
      <TextField name="title" label="عنوان الجلسة" required minLength={2} maxLength={180} wide placeholder="مثل: اللقاء الأول — مدخل إلى موضوع الدورة" />
      <SessionDates readOnly={scheduleLocked} editing={Boolean(item)} />
    </div>
    {item ? <FormSection title="حالة الجلسة"><SelectField name="active" label="حالة الجلسة" required disabled={scheduleLocked}><option value="true">جلسة قائمة</option><option value="false">ملغاة</option></SelectField></FormSection> : <HiddenField name="active" value="true" />}
    <p className="hint">{scheduleLocked ? 'للدفعة تسجيلات قائمة؛ يمكنك تعديل عنوان الجلسة، مع بقاء مواعيدها وحالتها محفوظة.' : item ? 'يجب أن تقع الجلسة ضمن موعد الدورة، وألا تتداخل مع جلسة أخرى.' : 'حدد بداية هذه الجلسة ونهايتها ضمن فترة الدفعة الموضحة أعلاه. تظهر تعارضات المواعيد أثناء الإدخال.'}</p>
  </TrainingForm>;
}

export function TrainerAssignmentForm({ offering, trainers, assignedIds = [], validationData, onSuccess }: { offering: TrainingOffering; trainers: TrainingTrainer[]; assignedIds?: string[]; validationData?: AssignmentValidationData } & SuccessHandler) {
  const [search, setSearch] = useState('');
  const availableTrainers = trainers.filter((trainer) => trainer.active && !assignedIds.includes(trainer.id));
  const needle = search.trim().toLocaleLowerCase('ar');
  const shown = needle ? availableTrainers.filter((trainer) => `${trainer.display_name} ${trainer.specialty}`.toLocaleLowerCase('ar').includes(needle)) : availableTrainers;
  if (!availableTrainers.length) return <p className="notice">{trainers.some((trainer) => trainer.active) ? 'جميع المدربين المتاحين مسندون إلى هذه الدفعة.' : <>لا يوجد مدربون بعد. المدرب هو مستخدم له دور «مدرب»؛ أضفه من قسم <a href="/admin/users">المستخدمين</a> ثم عُد لإسناده.</>}</p>;
  return <TrainingForm key={offering.id} action={assignTrainer} blockWhenDirty validationContext={{ ...validationData, entity: 'assignment', creating: false, offering, trainers }} recordVersion={offering.version} defaults={{ trainer_id: availableTrainers.length === 1 ? availableTrainers[0].id : '', enabled: 'true' }} resetOnSuccess onSuccess={onSuccess} submitLabel="إسناد المدرب" confirmationMessage={offering.status === 'published' ? 'سيظهر المدرب المسند فورًا للمتدربين في الدفعة المنشورة. هل تريد المتابعة؟' : offering.status === 'closed' ? 'سيظهر هذا الإسناد للمسجلين الحاليين رغم إغلاق التسجيل. هل تريد المتابعة؟' : undefined}>
    <HiddenField name="offering_id" value={offering.id} /><HiddenField name="expected_version" value={offering.version} /><HiddenField name="enabled" value="true" />
    {availableTrainers.length > 1 && <div className="field"><label htmlFor={`trainer-search-${offering.id}`}>ابحث عن مدرب بالاسم</label><input id={`trainer-search-${offering.id}`} type="search" value={search} onChange={(event) => setSearch(event.target.value)} maxLength={160} autoComplete="off" /></div>}
    <SelectField name="trainer_id" label="اختر مدربًا لهذه الدفعة" required><option value="">{shown.length ? 'اختر المدرب' : 'لا يوجد مدرب بهذا الاسم'}</option>{shown.map((trainer) => <option value={trainer.id} key={trainer.id}>{trainer.display_name}{trainer.specialty ? ` — ${trainer.specialty}` : ''}</option>)}</SelectField>
    <p className="hint">يمكن إسناد أكثر من مدرب. يتحقق النظام من تعارض المواعيد تلقائيًا.</p>
  </TrainingForm>;
}

export function UnassignTrainerForm({ offering, trainer, validationData, onSuccess }: { offering: TrainingOffering; trainer: Pick<TrainingTrainer, 'id' | 'display_name'>; validationData?: AssignmentValidationData } & SuccessHandler) {
  return <div className="training-inline-action"><TrainingForm key={`${offering.id}:${trainer.id}`} action={assignTrainer} blockWhenDirty validationPresentation="action" validationContext={{ ...validationData, entity: 'assignment', creating: false, offering }} recordVersion={offering.version} defaults={{ trainer_id: trainer.id, enabled: 'false' }} onSuccess={onSuccess} submitLabel={`إزالة إسناد ${trainer.display_name}`} submitTone="secondary" confirmationMessage={offering.status === 'published' ? 'سيختفي هذا المدرب فورًا من الدفعة المنشورة إذا بقي مدرب مفعّل آخر. هل تريد المتابعة؟' : offering.status === 'closed' ? 'سيختفي هذا المدرب من بيانات الدفعة التي يطّلع عليها المسجلون الحاليون. هل تريد المتابعة؟' : undefined}>
    <HiddenField name="offering_id" value={offering.id} /><HiddenField name="trainer_id" value={trainer.id} /><HiddenField name="expected_version" value={offering.version} /><HiddenField name="enabled" value="false" />
  </TrainingForm></div>;
}

export function PublishOfferingForm({ course, offering, onSuccess, disabled = false }: { course: TrainingCourse; offering: TrainingOffering; disabled?: boolean } & SuccessHandler) {
  if (course.status === 'archived' || offering.status === 'archived' || offering.status === 'published') return null;
  const confirmationMessage = course.status === 'draft'
    ? 'ستظهر صفحة الدورة وهذه الدفعة للمتدربين، وسيصبح التسجيل متاحًا وفق موعده. هل تريد نشرهما الآن؟'
    : offering.status === 'closed'
      ? 'ستظهر هذه الدفعة مجددًا للمتدربين، وسيُعاد فتح التسجيل وفق موعده. هل تريد المتابعة؟'
      : 'ستظهر هذه الدفعة للمتدربين في صفحة الدورة، وسيصبح التسجيل متاحًا وفق موعده. هل تريد نشرها الآن؟';
  return <TrainingForm key={offering.id} action={publishTrainingOffering} blockWhenDirty recordVersion={offering.version} defaults={{}} onSuccess={onSuccess} submitDisabled={disabled} submitLabel={course.status === 'draft' ? 'نشر الدورة والدفعة الآن' : offering.status === 'closed' ? 'إعادة فتح التسجيل' : 'نشر الدفعة الآن'} confirmationMessage={confirmationMessage}>
    <HiddenField name="offering_id" value={offering.id} /><HiddenField name="expected_version" value={offering.version} /><HiddenField name="expected_course_version" value={course.version} />
  </TrainingForm>;
}

export function PublishCourseForm({ course, disabled = false }: { course: TrainingCourse; disabled?: boolean }) {
  if (course.status !== 'draft') return null;
  return <TrainingForm action={transitionTraining} blockWhenDirty recordVersion={course.version} defaults={{}} submitDisabled={disabled} submitLabel="نشر صفحة الدورة الآن" confirmationMessage="ستظهر صفحة الدورة للمتدربين في الكتالوج دون نشر دفعاتها. هل تريد نشرها الآن؟">
    <HiddenField name="entity" value="course" /><HiddenField name="entity_id" value={course.id} /><HiddenField name="expected_version" value={course.version} /><HiddenField name="new_status" value="published" />
  </TrainingForm>;
}

export function TransitionForm({ entity, item, onSuccess, hidePublish = entity === 'offering' }: { entity: 'course' | 'offering'; item: { id: string; version: number; status: string; occupied_seats?: number }; hidePublish?: boolean } & SuccessHandler) {
  if (entity === 'offering' && item.status === 'archived' && (item.occupied_seats ?? 0) > 0) return <p className="notice">تحتوي هذه الدفعة المؤرشفة على تسجيلات قائمة؛ تبقى بياناتها متاحة للمسجلين، ولا يمكن إعادتها إلى مسودة.</p>;
  const transitions = item.status === 'archived'
    ? [{ status: 'draft', label: 'استعادة كمسودة', tone: 'primary' as const }]
    : [
      ...(!hidePublish && item.status === 'draft' ? [{ status: 'published', label: entity === 'course' ? 'نشر الدورة' : 'نشر الدفعة', tone: 'primary' as const }] : []),
      ...(!hidePublish && entity === 'offering' && item.status === 'closed' ? [{ status: 'published', label: 'إعادة فتح التسجيل', tone: 'primary' as const }] : []),
      ...(entity === 'offering' && item.status === 'published' ? [{ status: 'closed', label: 'إغلاق التسجيل', tone: 'secondary' as const }] : []),
      { status: 'archived', label: entity === 'course' ? 'أرشفة الدورة' : 'أرشفة الدفعة', tone: 'secondary' as const },
    ];
  return <><div className="training-transition-actions">{transitions.map((transition) => <TrainingForm key={`${item.id}:${transition.status}`} action={transitionTraining} blockWhenDirty recordVersion={item.version} defaults={{}} onSuccess={onSuccess} submitLabel={transition.label} submitTone={transition.tone} confirmationMessage={transition.status === 'closed'
    ? 'سيتوقف قبول تسجيلات جديدة في هذه الدفعة فورًا، مع بقاء وصول المسجلين الحاليين. هل تريد إغلاق التسجيل؟'
    : transition.status === 'archived' ? entity === 'course'
      ? 'ستتوقف الدورة عن الظهور في الكتالوج. هل تريد أرشفتها؟'
      : (item.occupied_seats ?? 0) > 0
        ? 'ستتوقف الدفعة عن الظهور في الكتالوج، ولن يمكن استعادتها كمسودة ما دامت تسجيلاتها محفوظة. هل تريد أرشفتها؟'
        : 'ستتوقف الدفعة عن الظهور في الكتالوج. هل تريد أرشفتها؟' : undefined}>
    <HiddenField name="entity" value={entity} /><HiddenField name="entity_id" value={item.id} /><HiddenField name="expected_version" value={item.version} /><HiddenField name="new_status" value={transition.status} />
  </TrainingForm>)}</div><p className="hint">{entity === 'course' ? 'الأرشفة تخفي الدورة ودفعاتها من الكتالوج، مع الحفاظ على وصول المتدربين المسجلين.' : 'الإغلاق والأرشفة يوقفان ظهور الدفعة في الكتالوج، مع الحفاظ على وصول المسجلين إلى بياناتها.'}</p></>;
}
