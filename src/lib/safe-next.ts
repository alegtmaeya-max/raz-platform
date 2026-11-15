/** Accept only same-origin learner destinations after sign-in; anything else goes to /my-courses. */
const ALLOWED = /^\/(my-courses|enroll|help|courses)(\/[A-Za-z0-9\-_/]*)?$/;
export function safeLearnerNext(value: unknown): string {
  if (typeof value !== 'string' || value.length > 200) return '/my-courses';
  return ALLOWED.test(value) && !value.includes('//') ? value : '/my-courses';
}
