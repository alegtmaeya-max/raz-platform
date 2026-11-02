// This project uses modern publishable keys, never a secret or legacy role JWT.
export function isPublishableSupabaseKey(value: string | undefined): value is string {
  return typeof value === 'string' && /^sb_publishable_[A-Za-z0-9_-]+$/.test(value);
}
