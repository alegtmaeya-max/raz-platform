'use client';
import { createBrowserClient } from '@supabase/ssr';
import { supabaseConfig } from '@/lib/config';

export function browserSupabase() {
  const config = supabaseConfig();
  if (!config) throw new Error('Authentication is not configured');
  return createBrowserClient(config.url, config.key);
}
