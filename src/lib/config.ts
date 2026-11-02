import { isPublishableSupabaseKey } from './public-supabase-key';

export function supabaseConfig() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !isPublishableSupabaseKey(key)) return null;
  try { if (new URL(url).protocol !== 'https:') return null; } catch { return null; }
  return { url, key };
}

export function phoneAuthReady() {
  return Boolean(supabaseConfig() && process.env.NEXT_PUBLIC_PHONE_AUTH_ENABLED === 'true'
    && process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY);
}
