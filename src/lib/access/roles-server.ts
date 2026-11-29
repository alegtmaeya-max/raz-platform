import 'server-only';
import { requireStaff } from './server';
import { parseRoles, type RoleSummary } from './roles';
import type { Permission } from './permissions';

/** Reads the role list through the database (roles.manage, users.view or users.manage). */
export async function readRoles(requirement: Permission = 'roles.manage'): Promise<{ roles: RoleSummary[]; context: Awaited<ReturnType<typeof requireStaff>>['context'] }> {
  const { db, context } = await requireStaff(requirement);
  const { data, error } = await db.rpc('roles_list');
  const roles = error ? null : parseRoles(data);
  if (!roles) throw new Error('Roles could not be loaded');
  return { roles, context };
}
