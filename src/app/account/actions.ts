'use server';
import { revalidatePath } from 'next/cache';
import { readAccess } from '@/lib/access/server';
import { parseProfileForm, parseTrainerForm, profileErrorMessage } from '@/lib/profile/input';

export type ProfileActionResult = { error?: string; message?: string };

async function signedIn() {
  const access = await readAccess();
  if (access.kind !== 'session' || !access.context.session_valid) return { error: 'تعذر التحقق من الجلسة. سجّل الدخول ثم حاول مجددًا.' } as const;
  if (access.context.must_change_password) return { error: 'غيّر كلمة المرور المؤقتة أولًا.' } as const;
  return { db: access.db } as const;
}

export async function saveProfile(_: ProfileActionResult, form: FormData): Promise<ProfileActionResult> {
  const input = parseProfileForm(form);
  if ('error' in input) return { error: input.error };
  const who = await signedIn();
  if ('error' in who) return { error: who.error };
  const { data, error } = await who.db.rpc('profile_update', { new_name: input.value.name, new_phone: input.value.phone ?? '' });
  if (error) return { error: profileErrorMessage(error) };
  revalidatePath('/account');
  const changed = Array.isArray((data as { changed?: unknown } | null)?.changed) ? ((data as { changed: unknown[] }).changed.length) : 0;
  return { message: changed ? 'حُفظت بياناتك. الاسم الجديد سيُطبع على شهاداتك القادمة فقط.' : 'لا يوجد تغيير يحتاج إلى حفظ.' };
}

export async function submitTrainerProfile(_: ProfileActionResult, form: FormData): Promise<ProfileActionResult> {
  const input = parseTrainerForm(form);
  if ('error' in input) return { error: input.error };
  const who = await signedIn();
  if ('error' in who) return { error: who.error };
  const { data, error } = await who.db.rpc('trainer_profile_submit', { new_display_name: input.value.name, new_specialty: input.value.specialty, new_bio: input.value.bio });
  if (error) return { error: profileErrorMessage(error) };
  revalidatePath('/account');
  revalidatePath('/admin/training/trainers');
  revalidatePath('/admin');
  return { message: (data as { replaced?: boolean } | null)?.replaced
    ? 'استُبدل طلبك السابق بهذا الطلب الجديد. سيبقى ملفك المعروض كما هو حتى يعتمده المسؤول.'
    : 'أُرسل ملفك للاعتماد. سيبقى ملفك المعروض كما هو حتى يعتمده المسؤول.' };
}
