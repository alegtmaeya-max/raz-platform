/**
 * Only the proxy may rotate a refresh token, because only the proxy can store the new cookies on the response.
 * A Server Component, route handler or action that rotated it would revoke the token still held by the browser, and the next
 * request carrying that token (after the 10 s reuse interval) would be treated as reuse and end the whole session.
 * The Auth client refreshes on its own whenever the access token is inside its 90 s margin, so server-side clients refuse that call.
 * The client then keeps using the access token it still has (documented behaviour of the installed auth-js) or, if the token has
 * really expired, reports no session, and the visitor is sent to sign in again.
 */
type Fetch = typeof fetch;

export function isRefreshRequest(input: Parameters<Fetch>[0]): boolean {
  try {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    return url.pathname.endsWith('/auth/v1/token') && url.searchParams.get('grant_type') === 'refresh_token';
  } catch { return false; }
}

export function refuseRefresh(next: Fetch, onRefused?: () => void): Fetch {
  return async (input, init) => {
    if (!isRefreshRequest(input)) return next(input, init);
    onRefused?.();
    return new Response(JSON.stringify({ code: 400, error_code: 'refresh_refused_outside_proxy', msg: 'Session refresh happens in the proxy only' }),
      { status: 400, headers: { 'Content-Type': 'application/json' } });
  };
}
