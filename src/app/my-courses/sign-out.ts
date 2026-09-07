'use server';
import { redirect } from 'next/navigation';
import { endCurrentSession } from '@/lib/access/session';
export async function signOut() {
  await endCurrentSession();
  redirect('/access');
}
