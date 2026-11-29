import { cookies } from 'next/headers';
import { connection, type NextRequest } from 'next/server';
import { ResponseBodyError } from 'openid-client';

import { CSRF_COOKIE } from '@/lib/auth/constants';
import { LOGIN_COOKIE, PRIVATE_COOKIE, READABLE_COOKIE } from '@/lib/server/cookies';
import { newCsrfToken } from '@/lib/server/csrf';
import { serverEnv } from '@/lib/server/env';
import { logEvent } from '@/lib/server/log';
import { unsealLoginTransaction } from '@/lib/server/login-transaction';
import { redeemCode } from '@/lib/server/oidc';
import { seeOther } from '@/lib/server/responses';
import { loadSession, saveSession } from '@/lib/server/session';
import { newSession } from '@/lib/server/session-data';

/**
 * Keycloak sends the browser back here with an authorization code. The code is redeemed
 * server-side with the PKCE verifier from the sign-in cookie; the tokens go into the sealed
 * session cookie and never into the page. The sign-in cookie is spent either way.
 */
export async function GET(request: NextRequest) {
  await connection();
  const env = serverEnv();
  const jar = await cookies();
  const transaction = await unsealLoginTransaction(
    jar.get(LOGIN_COOKIE)?.value,
    env.SESSION_SECRET,
  );
  jar.set(LOGIN_COOKIE, '', { ...PRIVATE_COOKIE, maxAge: 0 });

  const failure = request.nextUrl.searchParams.get('error');
  if (failure !== null) {
    // `access_denied` is the user cancelling; anything else is logged by its code only.
    if (failure !== 'access_denied') {
      logEvent('warn', 'Keycloak returned a sign-in error', { error: failure.slice(0, 64) });
    }
    return seeOther(
      `/login?error=${failure === 'access_denied' ? 'denied' : 'failed'}`,
      env.APP_ORIGIN,
    );
  }
  if (transaction === undefined) return seeOther('/login?error=expired', env.APP_ORIGIN);

  let redeemed: Awaited<ReturnType<typeof redeemCode>>;
  try {
    redeemed = await redeemCode(request.nextUrl.search, transaction);
  } catch (error) {
    logEvent('warn', 'Could not complete a sign-in', {
      error:
        error instanceof ResponseBodyError
          ? error.error
          : error instanceof Error
            ? error.name
            : 'unknown',
    });
    return seeOther('/login?error=failed', env.APP_ORIGIN);
  }

  const data = newSession(redeemed.tokens, redeemed.claims, newCsrfToken(), Date.now());
  if (data === undefined) {
    logEvent('warn', 'Refused a sign-in without a tenant or refresh token');
    return seeOther('/login?error=no_tenant', env.APP_ORIGIN);
  }

  const { iron } = await loadSession(jar);
  await saveSession(iron, data);
  jar.set(CSRF_COOKIE, data.csrfToken, {
    ...READABLE_COOKIE,
    maxAge: Math.max(env.SESSION_MAX_AGE_SECONDS - 60, 60),
  });
  logEvent('info', 'Signed in', { tenant: data.user.tenantId });
  return seeOther(transaction.returnTo, env.APP_ORIGIN);
}
