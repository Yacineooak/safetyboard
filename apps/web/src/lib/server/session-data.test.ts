import { sealData, unsealData } from 'iron-session';
import { describe, expect, it } from 'vitest';

import {
  needsRefresh,
  newSession,
  parseSession,
  refreshedSession,
  refreshTokenExpired,
  type SessionData,
  userFromClaims,
} from './session-data';

const TENANT = '8c670997-b241-4217-b1b9-0f25fffe5ec1';
const NOW = 1_800_000_000_000;
const claims = {
  sub: '55c3b478-763e-492a-ac82-35c7a7358c25',
  tenant_id: TENANT,
  roles: ['manager', 'admin', 'offline_access', 'manager'],
  name: 'Amara Okafor',
  email: 'admin@alder.example',
};
const tokens = {
  access_token: 'access-1',
  refresh_token: 'refresh-1',
  id_token: 'id-1',
  expires_in: 300,
  refresh_expires_in: 1_800,
};

function session(overrides: Partial<SessionData> = {}): SessionData {
  const created = newSession(tokens, claims, 'csrf-1', NOW);
  if (created === undefined) throw new Error('expected a session');
  return { ...created, ...overrides };
}

describe('userFromClaims', () => {
  it('keeps the tenant, the known roles once each, the name and the email', () => {
    expect(userFromClaims(claims)).toEqual({
      sub: claims.sub,
      tenantId: TENANT,
      roles: ['admin', 'manager'],
      name: 'Amara Okafor',
      email: 'admin@alder.example',
    });
  });

  it('falls back from the name to the username, then the email', () => {
    expect(userFromClaims({ ...claims, name: ' ', preferred_username: 'amara' })?.name).toBe(
      'amara',
    );
    expect(userFromClaims({ sub: 's', tenant_id: TENANT, email: 'a@b.example' })?.name).toBe(
      'a@b.example',
    );
    expect(userFromClaims({ sub: 's', tenant_id: TENANT })).toEqual({
      sub: 's',
      tenantId: TENANT,
      roles: [],
      name: 'Signed-in user',
    });
  });

  it('refuses a token without a valid tenant', () => {
    expect(userFromClaims({ ...claims, tenant_id: undefined })).toBeUndefined();
    expect(userFromClaims({ ...claims, tenant_id: 'alder-works' })).toBeUndefined();
  });
});

describe('newSession', () => {
  it('records the tokens and when they expire', () => {
    expect(session()).toMatchObject({
      version: 1,
      accessToken: 'access-1',
      accessTokenExpiresAt: NOW + 300_000,
      refreshToken: 'refresh-1',
      refreshTokenExpiresAt: NOW + 1_800_000,
      idToken: 'id-1',
      csrfToken: 'csrf-1',
      signedInAt: NOW,
    });
  });

  it('assumes a short lifetime when the server gives none, and no refresh expiry for 0', () => {
    const created = newSession(
      { access_token: 'a', refresh_token: 'r', id_token: 'i', refresh_expires_in: 0 },
      claims,
      'c',
      NOW,
    );
    expect(created?.accessTokenExpiresAt).toBe(NOW + 60_000);
    expect(created).not.toHaveProperty('refreshTokenExpiresAt');
  });

  it('needs a refresh token, an ID token and a tenant', () => {
    const { refresh_token: _refresh, ...withoutRefresh } = tokens;
    const { id_token: _id, ...withoutId } = tokens;
    expect(newSession(withoutRefresh, claims, 'c', NOW)).toBeUndefined();
    expect(newSession(withoutId, claims, 'c', NOW)).toBeUndefined();
    expect(newSession(tokens, { sub: 's' }, 'c', NOW)).toBeUndefined();
  });
});

describe('refreshedSession', () => {
  it('rotates the tokens and moves the expiries, keeping the CSRF token', () => {
    const later = NOW + 250_000;
    const refreshed = refreshedSession(
      session(),
      { access_token: 'access-2', refresh_token: 'refresh-2', id_token: 'id-2', expires_in: 300 },
      { ...claims, roles: ['viewer'] },
      later,
    );
    expect(refreshed).toMatchObject({
      accessToken: 'access-2',
      accessTokenExpiresAt: later + 300_000,
      refreshToken: 'refresh-2',
      idToken: 'id-2',
      csrfToken: 'csrf-1',
      signedInAt: NOW,
      user: { roles: ['viewer'] },
    });
    // Keycloak did not say how long the new refresh token lives: no stale expiry is kept.
    expect(refreshed).not.toHaveProperty('refreshTokenExpiresAt');
  });

  it('keeps what the response leaves out', () => {
    const refreshed = refreshedSession(session(), { access_token: 'access-2' }, undefined, NOW);
    expect(refreshed).toMatchObject({
      refreshToken: 'refresh-1',
      idToken: 'id-1',
      user: { roles: ['admin', 'manager'] },
    });
  });
});

describe('expiry checks', () => {
  it('refreshes a minute before the access token expires', () => {
    const current = session();
    expect(needsRefresh(current, NOW + 239_999)).toBe(false);
    expect(needsRefresh(current, NOW + 240_000)).toBe(true);
    expect(needsRefresh(current, NOW + 299_000, 0)).toBe(false);
  });

  it('knows when Keycloak would refuse the refresh token', () => {
    const current = session();
    expect(refreshTokenExpired(current, NOW + 1_799_999)).toBe(false);
    expect(refreshTokenExpired(current, NOW + 1_800_000)).toBe(true);
    const { refreshTokenExpiresAt: _gone, ...unbounded } = current;
    expect(refreshTokenExpired(unbounded, NOW + 10 ** 9)).toBe(false);
  });
});

describe('sealing', () => {
  const password = 'a-test-only-password-of-32-chars!!';

  it('round-trips through an iron seal, and nothing in the seal is readable', async () => {
    const current = session();
    const seal = await sealData(current, { password, ttl: 3_600 });
    expect(seal).not.toContain('access-1');
    expect(seal).not.toContain('Amara');
    expect(parseSession(await unsealData(seal, { password, ttl: 3_600 }))).toEqual(current);
  });

  it('reads a tampered seal, another password or an older shape as signed out', async () => {
    const seal = await sealData(session(), { password, ttl: 3_600 });
    const tampered = `${seal.slice(0, -4)}AAAA`;
    expect(parseSession(await unsealData(tampered, { password, ttl: 3_600 }))).toBeUndefined();
    expect(
      parseSession(await unsealData(seal, { password: 'b'.repeat(32), ttl: 3_600 })),
    ).toBeUndefined();
    expect(parseSession({ ...session(), version: 0 })).toBeUndefined();
    expect(parseSession({})).toBeUndefined();
  });
});
