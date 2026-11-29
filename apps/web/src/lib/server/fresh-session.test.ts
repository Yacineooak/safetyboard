// @vitest-environment node
import { ResponseBodyError } from 'openid-client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { sessionData } from '@/test/cookie-jar';

import { ensureFresh } from './fresh-session';

const refreshTokens = vi.hoisted(() => vi.fn<(refreshToken: string) => Promise<unknown>>());
vi.mock('./oidc', () => ({ refreshTokens }));

const NOW = 1_800_000_000_000;
let token = 0;

beforeEach(() => {
  refreshTokens.mockReset();
  vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
});

/** A session whose access token has `left` ms to live, with a refresh token of its own. */
function expiring(left: number) {
  token += 1;
  return sessionData({
    accessTokenExpiresAt: NOW + left,
    refreshToken: `refresh-${String(token)}`,
    refreshTokenExpiresAt: NOW + 1_800_000,
  });
}

describe('ensureFresh', () => {
  it('leaves a token with more than a minute left alone', async () => {
    const session = expiring(120_000);
    expect(await ensureFresh(session, NOW)).toEqual({
      status: 'current',
      data: session,
      changed: false,
    });
    expect(refreshTokens).not.toHaveBeenCalled();
  });

  it('refreshes a token about to expire, and rotates what Keycloak rotated', async () => {
    const session = expiring(30_000);
    refreshTokens.mockResolvedValue({
      tokens: { access_token: 'access-2', refresh_token: 'refresh-next', expires_in: 300 },
      claims: undefined,
    });
    const fresh = await ensureFresh(session, NOW);
    expect(refreshTokens).toHaveBeenCalledWith(session.refreshToken);
    expect(fresh).toMatchObject({
      status: 'current',
      changed: true,
      data: {
        accessToken: 'access-2',
        refreshToken: 'refresh-next',
        accessTokenExpiresAt: NOW + 300_000,
      },
    });
  });

  it('refreshes once for concurrent requests carrying the same cookie', async () => {
    const session = expiring(0);
    refreshTokens.mockResolvedValue({ tokens: { access_token: 'access-2' }, claims: undefined });
    const results = await Promise.all([1, 2, 3].map(() => ensureFresh(session, NOW)));
    expect(refreshTokens).toHaveBeenCalledTimes(1);
    expect(results.every((r) => r.status === 'current' && r.data.accessToken === 'access-2')).toBe(
      true,
    );
  });

  it('signs out when Keycloak refuses the refresh token', async () => {
    refreshTokens.mockRejectedValue(
      new ResponseBodyError('invalid_grant', {
        cause: { error: 'invalid_grant' },
        response: new Response(null, { status: 400 }),
      }),
    );
    expect(await ensureFresh(expiring(10_000), NOW)).toEqual({ status: 'signed-out' });
  });

  it('signs out without asking when the refresh token has itself expired', async () => {
    const session = { ...expiring(0), refreshTokenExpiresAt: NOW - 1 };
    expect(await ensureFresh(session, NOW)).toEqual({ status: 'signed-out' });
    expect(refreshTokens).not.toHaveBeenCalled();
  });

  it('keeps a still-valid token when Keycloak is unreachable, and reports an expired one', async () => {
    refreshTokens.mockRejectedValue(new TypeError('fetch failed'));
    const stillValid = expiring(20_000);
    expect(await ensureFresh(stillValid, NOW)).toEqual({
      status: 'current',
      data: stillValid,
      changed: false,
    });
    expect(await ensureFresh(expiring(-1), NOW)).toEqual({ status: 'unavailable' });
  });
});
