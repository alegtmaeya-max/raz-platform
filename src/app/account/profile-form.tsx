'use client';
import { useActionState, useState } from 'react';
import { saveProfile, type ProfileActionResult } from './actions';
import { NAME_MAX, normalizeSaudiPhone, validateName } from '@/lib/profile/input';

export function ProfileForm({ name, email, phone }: { name: string; email: string; phone: string }) {
  const [state, action, pending] = useActionState<ProfileActionResult, FormData>(saveProfile, {});
  const [nameValue, setName] = useState(name), [phoneValue, setPhone] = useState(phone);
  const [touched, setTouched] = useState({ name: false, phone: false });
  const nameCheck = validateName(nameValue), phoneCheck = normalizeSaudiPhone(phoneValue);
  const nameError = touched.name && 'error' in nameCheck ? nameCheck.error : '';
  const phoneError = touched.phone && 'error' in phoneCheck ? phoneCheck.error : '';
  return <form action={action} className="form-stack" aria-busy={pending} noValidate>
    <label htmlFor="profile-name">الاسم الكامل</label>
    <input id="profile-name" name="name" value={nameValue} onChange={(e) => setName(e.target.value)} onBlur={() => setTouched((t) => ({ ...t, name: true }))}
      autoComplete="name" maxLength={NAME_MAX + 20} required disabled={pending} aria-invalid={Boolean(nameError)} aria-describedby="profile-name-hint profile-name-error" />
    <p className="hint profile-warning" id="profile-name-hint">هذا الاسم يُطبع على شهاداتك القادمة. الشهادات الصادرة لا تتغير.</p>
    <p className="form-error" id="profile-name-error" role={nameError ? 'alert' : undefined}>{nameError}</p>
    <label htmlFor="profile-email">البريد الإلكتروني</label>
    <input id="profile-email" value={email} readOnly dir="ltr" aria-describedby="profile-email-hint" />
    <p className="hint" id="profile-email-hint">لا يمكن تغيير البريد من هنا. إن احتجت تغييره فتواصل مع إدارة المنصة.</p>
    <label htmlFor="profile-phone">رقم الجوال (اختياري)</label>
    <input id="profile-phone" name="phone" type="tel" inputMode="tel" dir="ltr" value={phoneValue} onChange={(e) => setPhone(e.target.value)} onBlur={() => setTouched((t) => ({ ...t, phone: true }))}
      autoComplete="tel" placeholder="05XXXXXXXX" maxLength={20} disabled={pending} aria-invalid={Boolean(phoneError)} aria-describedby="profile-phone-hint profile-phone-error" />
    <p className="hint" id="profile-phone-hint">يُحفظ بصيغة +9665XXXXXXXX. اتركه فارغًا إن لم ترغب بإضافته.</p>
    <p className="form-error" id="profile-phone-error" role={phoneError ? 'alert' : undefined}>{phoneError}</p>
    <button className="button" disabled={pending || 'error' in nameCheck || 'error' in phoneCheck}>{pending ? 'جارٍ الحفظ…' : 'حفظ بياناتي'}</button>
    <div role="status" aria-live="polite">{state.error && <p className="form-error">{state.error}</p>}{state.message && <p className="form-success">{state.message}</p>}</div>
  </form>;
}
