// Shared by the deployed Edge Function and isolated integration QA.
// No Auth secrets or service credentials are accepted from the caller.
type Configuration = { url: string; publicKey: string; secretKey: string };
type Json = Record<string, unknown>;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
};
class Rejected extends Error {
  constructor(readonly status: number, readonly code: string) { super(code); }
}
function object(value: unknown): value is Json {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
function claims(token: string): Json {
  try {
    const part = token.split('.')[1].replaceAll('-', '+').replaceAll('_', '/');
    const decoded = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(part), c => c.charCodeAt(0))));
    if (object(decoded)) return decoded;
  } catch { /* Parsing alone is never authentication. */ }
  throw new Rejected(401, 'session_unavailable');
}
async function jsonBody(message: Request | Response, maxBytes: number): Promise<unknown> {
  if (!message.body) throw new Rejected(400, 'invalid_request');
  const reader = message.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Rejected(408, 'request_timeout')), 5000);
  });
  try {
    for (;;) {
      const chunk = await Promise.race([reader.read(), deadline]);
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > maxBytes) throw new Rejected(413, 'request_too_large');
      chunks.push(chunk.value);
    }
  } finally {
    clearTimeout(timer);
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let position = 0;
  for (const chunk of chunks) { bytes.set(chunk, position); position += chunk.byteLength; }
  try { return JSON.parse(new TextDecoder().decode(bytes)); }
  catch { throw new Rejected(400, 'invalid_request'); }
}
const response = (status: number, body: unknown) => new Response(JSON.stringify(body), {
  status, headers: { ...cors, 'Content-Type': 'application/json' },
});

export function createStaffMfaHandler(config: Configuration, transport: typeof fetch = fetch) {
  return async (request: Request): Promise<Response> => {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (request.method !== 'POST') return response(405, { code: 'method_not_allowed' });
    let ticket: string | undefined;
    let confirmed = false;
    let call: ((path: string, token: string, body?: unknown, privileged?: boolean) => Promise<unknown>) | undefined;
    try {
      if (!config.url || !config.publicKey || !config.secretKey) throw new Rejected(503, 'verification_unavailable');
      const endpoint = new URL(config.url);
      if (!['https:', 'http:'].includes(endpoint.protocol) || endpoint.username || endpoint.password) throw new Rejected(503, 'verification_unavailable');
      const authorization = request.headers.get('authorization') ?? '';
      if (!/^Bearer [A-Za-z0-9_.-]{20,8192}$/.test(authorization)) throw new Rejected(401, 'session_unavailable');
      if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) throw new Rejected(415, 'invalid_request');
      const body = await jsonBody(request, 512);
      if (!object(body) || Object.keys(body).some(key => !['factorId', 'code'].includes(key))
        || typeof body.factorId !== 'string' || !uuid.test(body.factorId)
        || typeof body.code !== 'string' || !/^[0-9]{6}$/.test(body.code)) throw new Rejected(400, 'invalid_request');
      const bearer = authorization.slice(7);
      call = async (path, token, input, privileged = false) => {
        const reply = await transport(new URL(path, endpoint), {
          method: input === undefined ? 'GET' : 'POST', redirect: 'error', cache: 'no-store',
          signal: AbortSignal.timeout(6000),
          headers: { apikey: privileged ? config.secretKey : config.publicKey,
            Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          ...(input === undefined ? {} : { body: JSON.stringify(input) }),
        });
        let data: unknown;
        try { data = await jsonBody(reply, 131072); }
        catch { throw new Rejected(503, 'verification_unavailable'); }
        if (!reply.ok) {
          const code = object(data) ? data.error_code ?? data.code : null;
          if (reply.status === 429 || code === 'PT429' || code === 'over_request_rate_limit') throw new Rejected(429, 'over_request_rate_limit');
          if (privileged && code === 'PT409') throw new Rejected(409, 'mfa_code_reused');
          if (privileged && code === 'PT403') throw new Rejected(403, 'mfa_factor_confirmation_required');
          if (['mfa_verification_failed', 'mfa_challenge_expired', 'mfa_verification_rejected'].includes(String(code))) {
            throw new Rejected(reply.status === 403 ? 403 : 422, String(code));
          }
          throw new Rejected(reply.status === 401 || reply.status === 403 ? reply.status : 503, 'verification_unavailable');
        }
        return data;
      };
      // Auth verifies the signature/expiry; PostgREST verifies the current
      // session and account state. No privileged request precedes these checks.
      const user = await call('/auth/v1/user', bearer);
      const context = await call('/rest/v1/rpc/access_context', bearer, {});
      const original = claims(bearer);
      if (!object(user) || typeof user.id !== 'string' || !object(context)
        || context.user_id !== user.id || context.session_valid !== true || context.status !== 'active'
        || original.sub !== user.id || typeof original.session_id !== 'string' || !uuid.test(original.session_id)) {
        throw new Rejected(401, 'session_unavailable');
      }
      const begun = await call('/rest/v1/rpc/staff_mfa_begin', config.secretKey, {
        subject: user.id, target_session: original.session_id, target_factor: body.factorId,
        original_mfa_epoch: Array.isArray(original.amr)
          ? original.amr.filter(object).find(item => item.method === 'totp' && Number.isSafeInteger(item.timestamp))?.timestamp ?? null : null,
      }, true);
      if (typeof begun !== 'string' || !uuid.test(begun)) throw new Rejected(503, 'verification_unavailable');
      ticket = begun;
      const challenge = await call(`/auth/v1/factors/${body.factorId}/challenge`, bearer, {});
      if (!object(challenge) || typeof challenge.id !== 'string' || !uuid.test(challenge.id)) throw new Rejected(503, 'verification_unavailable');
      const verified = await call(`/auth/v1/factors/${body.factorId}/verify`, bearer, { challenge_id: challenge.id, code: body.code });
      if (!object(verified) || typeof verified.access_token !== 'string' || typeof verified.refresh_token !== 'string'
        || !verified.refresh_token || !object(verified.user) || verified.user.id !== user.id) throw new Rejected(503, 'verification_unavailable');
      // These claims come only from this Auth verification response, never from
      // a user-provided "already verified" token, code digest, or timestamp.
      const elevated = claims(verified.access_token);
      const methods = Array.isArray(elevated.amr) ? elevated.amr.filter(object) : [];
      const epochs = methods.filter(item => item.method === 'totp' && Number.isSafeInteger(item.timestamp)).map(item => Number(item.timestamp));
      if (elevated.sub !== user.id || elevated.session_id !== original.session_id || elevated.aal !== 'aal2' || epochs.length !== 1) {
        throw new Rejected(503, 'verification_unavailable');
      }
      confirmed = await call('/rest/v1/rpc/staff_mfa_finish', config.secretKey, {
        ticket, verified_code: body.code, verified_epoch: epochs[0],
      }, true) === true;
      if (!confirmed) throw new Rejected(503, 'verification_unavailable');
      return response(200, { access_token: verified.access_token, refresh_token: verified.refresh_token, user: { id: user.id } });
    } catch (error) {
      // Never echo Auth/DB bodies, tokens, code, stack traces, or transport errors.
      return error instanceof Rejected ? response(error.status, { code: error.code }) : response(503, { code: 'verification_unavailable' });
    } finally {
      if (ticket && !confirmed && call) {
        try { await call('/rest/v1/rpc/staff_mfa_abort', config.secretKey, { ticket }, true); }
        catch { /* The short attempt lease expires even if cleanup is unavailable. */ }
      }
    }
  };
}
