import 'server-only';

import { createApiClient, type ApiClient } from '@safetyboard/shared';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { cache } from 'react';

import { clientAddress } from './bff-proxy';
import { serverEnv } from './env';
import { currentSession } from './session';
import type { SessionUser } from './session-data';

/**
 * The data access layer for Server Components: the signed-in user, or a redirect to sign in.
 * Only `SessionUser` (no token) leaves this module; read once per request.
 */
export const getCurrentUser = cache(async (): Promise<SessionUser> => {
  const session = await currentSession();
  if (session === undefined) redirect('/login');
  return session.user;
});

/** The CSRF token for forms this request renders (the sign-out form). */
export const getCsrfToken = cache(async (): Promise<string> => {
  const session = await currentSession();
  if (session === undefined) redirect('/login');
  return session.csrfToken;
});

/**
 * A typed API client for Server Components, calling the API directly with the session's
 * access token (`proxy.ts` refreshed it for this request). Never pass it, or its token, to a
 * Client Component: browser code calls the BFF at `/api/v1` instead. The browser's address
 * goes along when a trusted proxy recorded it (`clientAddress`), so the API's per-IP limit
 * counts each client, not this server.
 */
export const serverApi = cache(async (): Promise<ApiClient> => {
  const session = await currentSession();
  if (session === undefined) redirect('/login');
  const env = serverEnv();
  const client = clientAddress(await headers(), env.TRUSTED_PROXY_HOPS);
  return createApiClient({
    baseUrl: env.API_INTERNAL_URL,
    headers: {
      authorization: `Bearer ${session.accessToken}`,
      ...(client === undefined ? {} : { 'x-forwarded-for': client }),
    },
  });
});
