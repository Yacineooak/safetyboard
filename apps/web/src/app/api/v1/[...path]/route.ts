import { cookies } from 'next/headers';
import { connection, type NextRequest } from 'next/server';

import { CSRF_HEADER } from '@/lib/auth/constants';
import {
  forwardedRequestHeaders,
  forwardedResponseHeaders,
  isStateChanging,
  upstreamUrl,
} from '@/lib/server/bff-proxy';
import { csrfTokensMatch, isCrossSiteRead, requestOrigin } from '@/lib/server/csrf';
import { serverEnv } from '@/lib/server/env';
import { problemResponse } from '@/lib/server/problem';
import { loadSession } from '@/lib/server/session';

/**
 * The BFF: browser code calls the API through this route, on the app's own origin, with its
 * session cookie. The handler swaps the cookie for the session's access token (refreshed by
 * `proxy.ts` before it runs) and streams the API's answer back, server-sent events included.
 * The browser never holds a token, and the API never sees a cookie.
 */
async function forward(request: NextRequest, context: RouteContext<'/api/v1/[...path]'>) {
  await connection();
  const env = serverEnv();
  const changesState = isStateChanging(request.method);
  if (
    changesState
      ? requestOrigin(request.headers, env.APP_ORIGIN) !== 'same-origin'
      : isCrossSiteRead(request.headers)
  ) {
    return problemResponse('forbidden', 'Cross-site request refused.');
  }

  const { data } = await loadSession(await cookies());
  if (data === undefined) {
    return problemResponse('unauthorized', 'Sign in to continue.');
  }
  if (changesState && !csrfTokensMatch(request.headers.get(CSRF_HEADER), data.csrfToken)) {
    return problemResponse('forbidden', 'The CSRF token is missing or does not match.');
  }

  const url = upstreamUrl(
    env.API_INTERNAL_URL,
    (await context.params).path,
    request.nextUrl.search,
  );
  if (url === undefined) return problemResponse('not-found', 'No such API route.');

  let upstream: Response;
  try {
    upstream = await fetch(url, {
      method: request.method,
      headers: forwardedRequestHeaders(request.headers, data.accessToken),
      // Streamed, not buffered: uploads go through as they arrive.
      ...(changesState ? { body: request.body, duplex: 'half' } : {}),
      redirect: 'manual',
      cache: 'no-store',
      signal: request.signal,
    });
  } catch {
    if (request.signal.aborted) return new Response(null, { status: 499 });
    return problemResponse('service-unavailable', 'The API is temporarily unavailable.', {
      headers: { 'retry-after': '5' },
    });
  }
  return new Response(upstream.body, {
    status: upstream.status,
    headers: forwardedResponseHeaders(upstream.headers),
  });
}

export { forward as DELETE, forward as GET, forward as PATCH, forward as POST, forward as PUT };
