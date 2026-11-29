import { cookies } from 'next/headers';
import type { NextRequest } from 'next/server';

import { CSRF_COOKIE, CSRF_FIELD, CSRF_HEADER } from '@/lib/auth/constants';
import { READABLE_COOKIE } from '@/lib/server/cookies';
import { csrfTokensMatch, requestOrigin } from '@/lib/server/csrf';
import { serverEnv } from '@/lib/server/env';
import { logEvent } from '@/lib/server/log';
import { endSessionUrl } from '@/lib/server/oidc';
import { problemResponse } from '@/lib/server/problem';
import { seeOther } from '@/lib/server/responses';
import { loadSession } from '@/lib/server/session';

/** The token a form posts in `csrf_token`, or a script sends in `x-csrf-token`. */
async function providedToken(request: NextRequest): Promise<string | undefined> {
  const header = request.headers.get(CSRF_HEADER);
  if (header !== null) return header;
  const type = request.headers.get('content-type') ?? '';
  if (!type.startsWith('application/x-www-form-urlencoded') && !type.startsWith('multipart/')) {
    return undefined;
  }
  const value = (await request.formData()).get(CSRF_FIELD);
  return typeof value === 'string' ? value : undefined;
}

/**
 * Signs out: a same-origin POST with the CSRF token, never a GET a link or image could
 * trigger. The session cookies are deleted, then the browser goes to Keycloak's end-session
 * endpoint (RP-initiated logout) with the ID token as a hint, which ends the SSO session and
 * returns to this app.
 */
export async function POST(request: NextRequest) {
  const env = serverEnv();
  if (requestOrigin(request.headers, env.APP_ORIGIN) !== 'same-origin') {
    return problemResponse('forbidden', 'Cross-site sign-out refused.');
  }
  const jar = await cookies();
  const { iron, data } = await loadSession(jar);
  if (data !== undefined && !csrfTokensMatch(await providedToken(request), data.csrfToken)) {
    return problemResponse('forbidden', 'The CSRF token is missing or does not match.');
  }

  iron.destroy();
  jar.set(CSRF_COOKIE, '', { ...READABLE_COOKIE, maxAge: 0 });
  if (data === undefined) return seeOther('/login', env.APP_ORIGIN);

  try {
    return seeOther(await endSessionUrl(data.idToken), env.APP_ORIGIN);
  } catch (error) {
    // The cookies are gone either way; Keycloak's session ends at its own idle timeout.
    logEvent('warn', 'Signed out locally; the identity provider could not be reached', {
      error: error instanceof Error ? error.name : 'unknown',
    });
    return seeOther('/login?error=session_ended', env.APP_ORIGIN);
  }
}
