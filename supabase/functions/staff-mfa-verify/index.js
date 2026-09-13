import { createStaffMfaHandler } from '../_shared/staff-mfa-handler.ts';

// These runtime-owned secrets stay in the Edge Function. Authentication is
// explicitly enforced in the handler, including current SQL session state.
Deno.serve(createStaffMfaHandler({
  url: Deno.env.get('SUPABASE_URL') ?? '',
  publicKey: Deno.env.get('SUPABASE_ANON_KEY') ?? '',
  secretKey: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
}));
