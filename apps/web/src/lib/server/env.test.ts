import { describe, expect, it } from 'vitest';

import { parseServerEnv, ServerEnvError } from './env';

const valid = {
  APP_ORIGIN: 'http://localhost:3000/',
  API_INTERNAL_URL: 'http://api:4000/',
  OIDC_ISSUER: 'http://localhost:8080/realms/safetyboard/',
  OIDC_INTERNAL_URL: 'http://keycloak:8080/ignored-path',
  OIDC_CLIENT_SECRET: 'demo-only-web-client-secret',
  SESSION_SECRET: 'demo-only-session-secret-0123456789abcdef',
};

describe('parseServerEnv', () => {
  it('normalizes origins and base URLs, and applies defaults', () => {
    expect(parseServerEnv(valid)).toEqual({
      APP_ORIGIN: 'http://localhost:3000',
      API_INTERNAL_URL: 'http://api:4000',
      OIDC_ISSUER: 'http://localhost:8080/realms/safetyboard',
      OIDC_INTERNAL_URL: 'http://keycloak:8080',
      OIDC_CLIENT_ID: 'safetyboard-web',
      OIDC_CLIENT_SECRET: 'demo-only-web-client-secret',
      SESSION_SECRET: 'demo-only-session-secret-0123456789abcdef',
      SESSION_MAX_AGE_SECONDS: 36_000,
      // Browsers connect directly unless a deployment says otherwise.
      TRUSTED_PROXY_HOPS: 0,
    });
  });

  it('accepts a small number of trusted proxy hops, and nothing else', () => {
    expect(parseServerEnv({ ...valid, TRUSTED_PROXY_HOPS: '1' }).TRUSTED_PROXY_HOPS).toBe(1);
    for (const hops of ['-1', '6', '1.5', 'all']) {
      expect(() => parseServerEnv({ ...valid, TRUSTED_PROXY_HOPS: hops }), hops).toThrow(
        ServerEnvError,
      );
    }
  });

  it('treats empty variables as unset', () => {
    expect(parseServerEnv({ ...valid, OIDC_INTERNAL_URL: '' }).OIDC_INTERNAL_URL).toBeUndefined();
  });

  it('names what is wrong without echoing secrets', () => {
    const secret = 'too-short-secret';
    let message = '';
    try {
      parseServerEnv({ ...valid, SESSION_SECRET: secret, OIDC_ISSUER: 'ftp://x', APP_ORIGIN: '' });
    } catch (error) {
      expect(error).toBeInstanceOf(ServerEnvError);
      message = (error as Error).message;
    }
    expect(message).toContain('SESSION_SECRET: Must be at least 32 characters');
    expect(message).toContain('OIDC_ISSUER');
    expect(message).toContain('APP_ORIGIN');
    expect(message).not.toContain(secret);
  });
});
