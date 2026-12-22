// Edge Function invoked every minute by pg_cron + pg_net (see supabase/ops/notifications-schedule.sql).
// Secrets (supabase secrets set ...): NOTIFICATIONS_SECRET, RESEND_API_KEY, MAIL_FROM, SITE_URL, optional MAIL_REPLY_TO.
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by the platform. The service role
// exists only here; the web application never holds it.
import { createClient } from 'npm:@supabase/supabase-js@2.115.0';
import { dispatch, type ClaimedRow } from '../_shared/dispatch.ts';
import { resendProvider } from '../_shared/email-provider.ts';

function sameSecret(a: string, b: string) {
  if (a.length !== b.length || a.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

Deno.serve(async (request) => {
  if (request.method !== 'POST') return new Response('method not allowed', { status: 405 });
  const secret = Deno.env.get('NOTIFICATIONS_SECRET') ?? '';
  if (!sameSecret(request.headers.get('x-notifications-secret') ?? '', secret)) return new Response('unauthorized', { status: 401 });

  const apiKey = Deno.env.get('RESEND_API_KEY'), from = Deno.env.get('MAIL_FROM'), siteUrl = Deno.env.get('SITE_URL');
  // Not configured: leave the queue untouched so nothing is consumed before SMTP/provider is ready.
  if (!apiKey || !from || !siteUrl) return Response.json({ skipped: 'provider not configured' });

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await db.rpc('notification_claim', { batch: 20 });
  if (error) return Response.json({ error: 'claim failed' }, { status: 500 });

  // The center's display name comes from the organization settings; the built-in name is the fallback.
  const { data: org } = await db.rpc('organization_public');
  const organization = typeof org?.name === 'string' && org.name.trim() ? org.name : undefined;
  const provider = resendProvider(apiKey, from, Deno.env.get('MAIL_REPLY_TO') ?? undefined);
  const outcomes = await dispatch((data ?? []) as ClaimedRow[], provider, siteUrl, organization);
  for (const outcome of outcomes) {
    await db.rpc('notification_complete', { target: outcome.id, delivered: outcome.delivered, failure: outcome.error, permanent: outcome.permanent });
  }
  return Response.json({ claimed: outcomes.length, sent: outcomes.filter(o => o.delivered).length });
});
