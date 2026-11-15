/** Shared client-side password rule for staff and learners; Supabase Auth enforces its own minimum too. */
export function passwordProblem(password: string): string | null {
  if (password.length < 10) return 'كلمة المرور قصيرة. استخدم 10 أحرف على الأقل.';
  if (password.length > 128) return 'كلمة المرور طويلة جدًا.';
  if (!/[A-Za-z؀-ۿ]/.test(password) || !/[0-9٠-٩]/.test(password)) return 'استخدم حرفًا ورقمًا على الأقل في كلمة المرور.';
  return null;
}
