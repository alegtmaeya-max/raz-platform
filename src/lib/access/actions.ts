'use server';
import { redirect } from 'next/navigation';
import { endCurrentSession } from './session';
export async function signOut() {
  await endCurrentSession();
  redirect('/staff/access');
}
