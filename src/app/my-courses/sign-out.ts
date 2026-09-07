'use server';
import { redirect } from 'next/navigation';
import { serverSupabase } from '@/lib/supabase/server';
export async function signOut() {
  const db = await serverSupabase();
  if (db) {
    const { error } = await db.auth.signOut();
    if (error) throw new Error('Could not sign out');
  }
  redirect('/access');
}
