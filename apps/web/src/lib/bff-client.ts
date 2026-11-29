import { createApiClient, type ApiClient } from '@safetyboard/shared';
import type { Middleware } from 'openapi-fetch';

import { CSRF_COOKIE, CSRF_HEADER } from './auth/constants';

/** A cookie's value from `document.cookie`-style text. */
export function readCookie(cookies: string, name: string): string | undefined {
  for (const part of cookies.split(';')) {
    const [key, ...value] = part.trim().split('=');
    if (key === name) return decodeURIComponent(value.join('='));
  }
  return undefined;
}

/**
 * Sends the CSRF token on every state-changing request, and takes the user to sign in when
 * the BFF says the session is gone.
 */
export function bffMiddleware(environment: {
  readonly cookies: () => string;
  readonly signIn: (returnTo: string) => void;
  readonly currentPath: () => string;
}): Middleware {
  return {
    onRequest({ request }) {
      if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method)) {
        const token = readCookie(environment.cookies(), CSRF_COOKIE);
        if (token !== undefined) request.headers.set(CSRF_HEADER, token);
      }
      return request;
    },
    onResponse({ response }) {
      if (response.status === 401) environment.signIn(environment.currentPath());
      return response;
    },
  };
}

let client: ApiClient | undefined;

/**
 * The typed API client for Client Components. It calls the BFF on this origin (`/api/v1/*`,
 * the same paths as the API's OpenAPI document) with the session cookie; the BFF adds the
 * token. Browser only.
 */
export function bffClient(): ApiClient {
  if (client === undefined) {
    client = createApiClient({ baseUrl: window.location.origin, credentials: 'same-origin' });
    client.use(
      bffMiddleware({
        cookies: () => document.cookie,
        signIn: (returnTo) => {
          // A full navigation on purpose: the session is gone, and the proxy must see the
          // request to send the user through Keycloak again.
          // eslint-disable-next-line @next/next/no-location-assign-relative-destination
          window.location.assign(`/login?returnTo=${encodeURIComponent(returnTo)}`);
        },
        currentPath: () => `${window.location.pathname}${window.location.search}`,
      }),
    );
  }
  return client;
}

/**
 * Uploads a form (multipart) through the BFF with the CSRF header. openapi-fetch would
 * serialize the body itself; a file upload goes as the browser builds it.
 */
export async function bffUpload(path: string, form: FormData): Promise<Response> {
  const token = readCookie(document.cookie, CSRF_COOKIE);
  return fetch(path, {
    method: 'POST',
    body: form,
    credentials: 'same-origin',
    headers: token === undefined ? {} : { [CSRF_HEADER]: token },
  });
}
