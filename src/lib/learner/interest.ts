import 'server-only';
import { readAccess } from '@/lib/access/server';
import { parseInterests, type CourseInterest } from './interest-data';

export type { CourseInterest };
export type MyInterests = { signedIn: boolean; items: CourseInterest[] };

/** The visitor's own interests. A visitor, a disabled account or an unavailable lookup simply has none: the public pages never fail because of it. */
export async function readMyInterests(): Promise<MyInterests> {
  try {
    const access = await readAccess();
    if (access.kind !== 'session' || access.context.status !== 'active' || !access.context.session_valid || access.context.must_change_password) return { signedIn: false, items: [] };
    const { data, error } = await access.db.rpc('my_course_interests');
    return { signedIn: true, items: error ? [] : parseInterests(data) };
  } catch { return { signedIn: false, items: [] }; }
}
