import 'server-only';

import { ResponseBodyError } from 'openid-client';

import { logEvent } from './log';
import { refreshTokens } from './oidc';
import {
  needsRefresh,
  refreshedSession,
  refreshTokenExpired,
  type SessionData,
} from './session-data';
import { singleFlight } from './single-flight';

export type Freshness =
  | { readonly status: 'current'; readonly data: SessionData; readonly changed: boolean }
  /** Keycloak ended the session (logout elsewhere, idle or maximum lifetime): sign in again. */
  | { readonly status: 'signed-out' }
  /** The access token expired and Keycloak cannot be reached to renew it. */
  | { readonly status: 'unavailable' };

/** Concurrent requests share one refresh per refresh token (see `singleFlight`). */
const refreshOnce = singleFlight(refreshTokens, { reuseMs: 30_000 });

/**
 * The session with an access token that is good for at least another minute, refreshing it
 * server-side when needed. The caller saves the cookie when `changed` is true.
 */
export async function ensureFresh(data: SessionData, now = Date.now()): Promise<Freshness> {
  if (!needsRefresh(data, now)) return { status: 'current', data, changed: false };
  if (refreshTokenExpired(data, now)) return { status: 'signed-out' };
  try {
    const { tokens, claims } = await refreshOnce(data.refreshToken);
    return { status: 'current', data: refreshedSession(data, tokens, claims, now), changed: true };
  } catch (error) {
    if (error instanceof ResponseBodyError) {
      // Only the OAuth error code: the response may echo the token.
      logEvent('info', 'Keycloak refused the refresh token; the session is over', {
        error: error.error,
      });
      return { status: 'signed-out' };
    }
    logEvent('warn', 'Could not refresh the access token', {
      error: error instanceof Error ? error.name : 'unknown',
    });
    // Keep going while the current token still works; the next request tries again.
    return data.accessTokenExpiresAt > now
      ? { status: 'current', data, changed: false }
      : { status: 'unavailable' };
  }
}
