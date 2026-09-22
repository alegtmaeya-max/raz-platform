'use server';
import { redirect } from 'next/navigation';
import { readAccess } from './server';
import { endCurrentSession } from './session';
import { accountExitPath } from './types';
export async function signOut() {
  const access = await readAccess();
  const destination = accountExitPath(access.kind === 'session' ? access.context : null);
  await endCurrentSession();
  redirect(destination);
}
