'use server';
import { redirect } from 'next/navigation';
import { readAccess } from './server';
import { endCurrentSession } from './session';
import { accountExitPath, type ExitPortal } from './types';
export async function signOut(form: FormData) {
  const access = await readAccess();
  const requestedPortal = form.get('portal');
  const portal: ExitPortal | undefined = requestedPortal === 'staff' || requestedPortal === 'learner' ? requestedPortal : undefined;
  const destination = accountExitPath(access.kind === 'session' ? access.context : null, portal);
  await endCurrentSession();
  redirect(destination);
}
