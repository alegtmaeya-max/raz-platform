'use client';
import { useActionState, useState } from 'react';
import { submitTrainerProfile, type ProfileActionResult } from './actions';
import { TRAINER_BIO_MAX, TRAINER_NAME_MAX, TRAINER_SPECIALTY_MAX, squash } from '@/lib/profile/input';

export function TrainerProfileForm({ name, specialty, bio, pendingExists }: { name: string; specialty: string; bio: string; pendingExists: boolean }) {
  const [state, action, pending] = useActionState<ProfileActionResult, FormData>(submitTrainerProfile, {});
  const [nameValue, setName] = useState(name), [specialtyValue, setSpecialty] = useState(specialty), [bioValue, setBio] = useState(bio);
  const [touched, setTouched] = useState(false);
  const nameError = touched && squash(nameValue).length < 2 ? 'الاسم المعروض قصير. اكتب حرفين على الأقل.' : '';
  return <form action={action} className="form-stack" aria-busy={pending} noValidate>
    <label htmlFor="trainer-display-name">الاسم المعروض في صفحات الدورات</label>
    <input id="trainer-display-name" name="display_name" value={nameValue} onChange={(e) => setName(e.target.value)} onBlur={() => setTouched(true)}
      maxLength={TRAINER_NAME_MAX + 20} required disabled={pending} aria-invalid={Boolean(nameError)} aria-describedby="trainer-display-name-error" />
    <p className="form-error" id="trainer-display-name-error" role={nameError ? 'alert' : undefined}>{nameError}</p>
    <label htmlFor="trainer-specialty">التخصص</label>
    <input id="trainer-specialty" name="specialty" value={specialtyValue} onChange={(e) => setSpecialty(e.target.value)} maxLength={TRAINER_SPECIALTY_MAX} disabled={pending} />
    <label htmlFor="trainer-bio">النبذة التعريفية</label>
    <textarea id="trainer-bio" name="bio" rows={6} value={bioValue} onChange={(e) => setBio(e.target.value)} maxLength={TRAINER_BIO_MAX} disabled={pending} aria-describedby="trainer-bio-count" />
    <p className="hint" id="trainer-bio-count">{bioValue.length.toLocaleString('ar-SA-u-nu-latn')} من {TRAINER_BIO_MAX.toLocaleString('ar-SA-u-nu-latn')} حرفًا</p>
    <p className="hint profile-warning">لا يتغير ما يراه المتدربون إلا بعد أن يعتمده المسؤول.{pendingExists ? ' إرسال تعديل جديد يستبدل طلبك المنتظر.' : ''}</p>
    <button className="button" disabled={pending || squash(nameValue).length < 2}>{pending ? 'جارٍ الإرسال…' : pendingExists ? 'استبدال الطلب المنتظر' : 'إرسال للاعتماد'}</button>
    <div role="status" aria-live="polite">{state.error && <p className="form-error">{state.error}</p>}{state.message && <p className="form-success">{state.message}</p>}</div>
  </form>;
}
