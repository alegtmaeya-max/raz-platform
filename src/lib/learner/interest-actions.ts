'use server';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requireLearner } from '@/lib/access/server';
import { safeLearnerNext } from '@/lib/safe-next';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * «Notify me when a date opens» and its cancellation. Signing in is required (one click for a signed-in learner; a visitor is sent to sign in and
 * comes back to the course), which is what keeps unverified e-mail collection and abuse out without a captcha.
 */
export async function setCourseInterest(form: FormData) {
  const courseId = String(form.get('course_id') ?? ''), slug = String(form.get('slug') ?? '');
  const wanted = form.get('wanted') === '1';
  const back = safeLearnerNext(String(form.get('return') ?? '')) ;
  if (!uuid.test(courseId) || !slugPattern.test(slug) || slug.length > 120) redirect('/courses');
  const { db } = await requireLearner(`/courses/${slug}`);
  const { error } = await db.rpc('course_interest_set', { target_course: courseId, wanted });
  revalidatePath('/courses'); revalidatePath(`/courses/${slug}`); revalidatePath('/my-courses');
  const target = back === '/my-courses' ? back : back.startsWith('/courses') ? back : `/courses/${slug}`;
  redirect(error ? `${target}?interest=${error.code === '23514' ? 'limit' : 'error'}` : target);
}
