import { sealData } from 'iron-session';

import type { SessionData } from '@/lib/server/session-data';

/** Test-only configuration, the same shape as the compose stack's. */
export const TEST_ENV = {
  APP_ORIGIN: 'http://localhost:3000',
  API_INTERNAL_URL: 'http://api.test:4000',
  OIDC_ISSUER: 'http://keycloak.test:8080/realms/safetyboard',
  OIDC_CLIENT_SECRET: 'test-only-client-secret',
  SESSION_SECRET: 'test-only-session-secret-0123456789abcdef',
} as const;

export function useTestEnv(): void {
  Object.assign(process.env, TEST_ENV);
}

export interface CookieWrite {
  readonly name: string;
  readonly value: string;
  readonly options: Readonly<Record<string, unknown>>;
}

/**
 * Stands in for Next's `cookies()` store in route-handler tests: what the request carried, and
 * every cookie the handler wrote.
 */
export class FakeCookieJar {
  readonly values = new Map<string, string>();
  readonly writes: CookieWrite[] = [];

  get(name: string): { name: string; value: string } | undefined {
    const value = this.values.get(name);
    return value === undefined ? undefined : { name, value };
  }

  getAll(): { name: string; value: string }[] {
    return [...this.values].map(([name, value]) => ({ name, value }));
  }

  set(name: string, value: string, options: Readonly<Record<string, unknown>> = {}): void {
    this.writes.push({ name, value, options });
    if (value === '' || options.maxAge === 0) this.values.delete(name);
    else this.values.set(name, value);
  }

  written(name: string): CookieWrite | undefined {
    return this.writes.findLast((write) => write.name === name);
  }

  reset(): void {
    this.values.clear();
    this.writes.length = 0;
  }
}

export const jar = new FakeCookieJar();

/** A sealed session cookie, as the callback would have set it. */
export async function sealSession(data: SessionData): Promise<string> {
  return sealData(data, { password: TEST_ENV.SESSION_SECRET, ttl: 36_000 });
}

export function sessionData(overrides: Partial<SessionData> = {}): SessionData {
  const now = Date.now();
  return {
    version: 1,
    user: {
      sub: '55c3b478-763e-492a-ac82-35c7a7358c25',
      tenantId: '8c670997-b241-4217-b1b9-0f25fffe5ec1',
      roles: ['manager'],
      name: 'Lukas Brandt',
      email: 'manager@alder.example',
    },
    accessToken: 'access-token-1',
    accessTokenExpiresAt: now + 300_000,
    refreshToken: 'refresh-token-1',
    refreshTokenExpiresAt: now + 1_800_000,
    idToken: 'id-token-1',
    csrfToken: 'csrf-token-1',
    signedInAt: now,
    ...overrides,
  };
}
