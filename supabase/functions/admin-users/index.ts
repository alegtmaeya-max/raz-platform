// Edge Function `admin-users` (verify_jwt = true). Creates accounts, sets temporary passwords, changes emails,
// bans/unbans, archives and deletes accounts on behalf of an administrator. The administrator's JWT is verified by the platform gateway and again by
// the database functions it calls; SUPABASE_SERVICE_ROLE_KEY exists only here, never in the web application.
// SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY are provided by the platform: no secrets to set.
import { createClient } from 'npm:@supabase/supabase-js@2.115.0';
import { handleAdminUsers } from '../_shared/admin-users.ts';

Deno.serve(async (request) => {
  const authorization = request.headers.get('authorization') ?? '';
  const url = Deno.env.get('SUPABASE_URL'), anon = Deno.env.get('SUPABASE_ANON_KEY'), service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !anon || !service) return Response.json({ error: 'not_configured' }, { status: 503 });
  if (!/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/.test(authorization)) return Response.json({ error: 'unauthorized' }, { status: 401 });
  const options = { auth: { persistSession: false, autoRefreshToken: false } };
  const caller = createClient(url, anon, { ...options, global: { headers: { Authorization: authorization } } });
  const admin = createClient(url, service, options).auth.admin;
  return handleAdminUsers(request, {
    caller: { rpc: (name, args) => caller.rpc(name, args) },
    admin: {
      createUser: (attributes) => admin.createUser(attributes),
      updateUserById: (id, attributes) => admin.updateUserById(id, attributes),
      deleteUser: (id) => admin.deleteUser(id),
    },
    random: (length) => crypto.getRandomValues(new Uint8Array(length)),
  });
});
