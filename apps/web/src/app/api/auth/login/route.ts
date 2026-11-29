import { connection, type NextRequest } from 'next/server';

import { safeReturnTo } from '@/lib/auth/return-to';
import { LOGIN_COOKIE, PRIVATE_COOKIE } from '@/lib/server/cookies';
import { serverEnv } from '@/lib/server/env';
import { logEvent } from '@/lib/server/log';
import { LOGIN_TTL_SECONDS, sealLoginTransaction } from '@/lib/server/login-transaction';
import { authorizationUrl, newLoginTransaction } from '@/lib/server/oidc';
import { seeOther } from '@/lib/server/responses';

/**
 * Starts a sign-in: a new PKCE verifier, state and nonce, sealed into a short-lived cookie,
 * then a redirect to Keycloak. `?returnTo=` is where to land afterwards (paths on this site
 * only).
 */
export async function GET(request: NextRequest) {
  // Always per request: never prerendered at build time, where there is no configuration.
  await connection();
  const env = serverEnv();
  const transaction = newLoginTransaction(
    safeReturnTo(request.nextUrl.searchParams.get('returnTo')),
  );

  let target: URL;
  try {
    target = await authorizationUrl(transaction);
  } catch (error) {
    logEvent('error', 'Sign-in is unavailable: the identity provider could not be reached', {
      error: error instanceof Error ? error.name : 'unknown',
    });
    return seeOther('/login?error=unavailable', env.APP_ORIGIN);
  }

  const response = seeOther(target, env.APP_ORIGIN);
  response.cookies.set(LOGIN_COOKIE, await sealLoginTransaction(transaction, env.SESSION_SECRET), {
    ...PRIVATE_COOKIE,
    maxAge: LOGIN_TTL_SECONDS,
  });
  return response;
}
