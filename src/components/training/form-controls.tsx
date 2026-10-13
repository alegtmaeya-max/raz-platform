export type TrainingFields = Record<string, string>;
export const TRAINING_DRAFT_DISCARDED_MESSAGE = 'تم التراجع عن التعديلات غير المحفوظة في هذا النموذج.';
export type TrainingDraft = { values: TrainingFields; baseline: TrainingFields; version?: number; dirty: boolean };
export type TrainingDraftEvent =
  | { type: 'discard'; defaults: TrainingFields; version?: number }
  | { type: 'edit'; name: string; value: string }
  | { type: 'refresh'; defaults: TrainingFields; version?: number }
  | { type: 'saved'; defaults: TrainingFields; sourceVersion?: number; savedVersion?: number; reset: boolean };

export function createTrainingDraft(values: TrainingFields, version?: number): TrainingDraft {
  return { values, baseline: values, version, dirty: false };
}

export function isTrainingSubmitBlocked(pending: boolean, submitDisabled: boolean, blockedByDraft: boolean) {
  return pending || submitDisabled || blockedByDraft;
}

export function hasOtherTrainingDraft(dirtyForms: Record<string, boolean>, currentId: string) {
  return Object.entries(dirtyForms).some(([id, dirty]) => id !== currentId && dirty);
}

export function trainingFieldsDiffer(values: TrainingFields, baseline: TrainingFields) {
  const keys = new Set([...Object.keys(values), ...Object.keys(baseline)]);
  return [...keys].some((key) => values[key] !== baseline[key]);
}

export function trainingDraftAnnouncement(hasUnsaved: boolean) {
  return hasUnsaved ? 'لديك تعديلات غير محفوظة. احفظ كل نموذج عدّلته أو تراجع عن تعديلاته قبل تنفيذ إجراءات النشر والحالة والإسناد.' : '';
}

export function trainerAccessChangeConfirmation(
  current: { userId: string | null; active: boolean },
  submitted: { userId: string; active: string },
) {
  if (submitted.userId !== (current.userId ?? '')) {
    return 'سيغيّر هذا الحفظ ربط حساب الدخول بملف المدرب، وقد يغيّر وصوله إلى الدفعات المسندة. هل تريد المتابعة؟';
  }
  if ((submitted.active === 'true') !== current.active) {
    return 'سيغيّر هذا الحفظ حالة تفعيل ملف المدرب وأهليته للإسناد والنشر. هل تريد المتابعة؟';
  }
  return undefined;
}

export function publishedCourseChangeConfirmation(currentSlug: string, submittedSlug: string) {
  if (submittedSlug.trim() !== currentSlug) {
    return 'سيغيّر هذا الحفظ رابط الدورة المنشورة، وقد تتوقف الروابط التي سبق مشاركتها عن العمل. هل تريد المتابعة؟';
  }
  return 'ستظهر التغييرات المحفوظة فورًا للمتدربين في صفحة الدورة المنشورة. هل تريد حفظها الآن؟';
}

// A draft and its concurrency token are one snapshot. Refreshes from another
// form may replace untouched state, but must never attach a newer token to an
// older unsaved payload. The database can then reject an actual stale write.
export function trainingDraftReducer(state: TrainingDraft, event: TrainingDraftEvent): TrainingDraft {
  if (event.type === 'discard') {
    // The save response can confirm a newer snapshot before refreshed props
    // arrive. Discard only the next edit, never that already confirmed save.
    if (state.version !== undefined && event.version !== undefined && event.version < state.version) {
      return createTrainingDraft(state.baseline, state.version);
    }
    return createTrainingDraft(event.defaults, event.version);
  }
  if (event.type === 'edit') {
    const values = { ...state.values, [event.name]: event.value };
    return { ...state, values, dirty: trainingFieldsDiffer(values, state.baseline) };
  }
  if (event.type === 'refresh') {
    if (state.dirty) return state;
    // A save result can arrive before the refreshed server tree. Never roll
    // a confirmed version back to the older props still on the screen.
    if (state.version !== undefined && event.version !== undefined && event.version < state.version) return state;
    return createTrainingDraft(event.defaults, event.version);
  }
  return createTrainingDraft(
    event.reset ? event.defaults : state.values,
    event.sourceVersion === undefined ? undefined : event.reset && event.sourceVersion === 0 ? 0 : event.savedVersion ?? state.version,
  );
}
