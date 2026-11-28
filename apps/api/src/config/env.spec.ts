import { describe, expect, it } from 'vitest';

import { ConfigError, parseEnv } from './env.js';

const minimal = { REDIS_URL: 'redis://default:pw@localhost:6379/0' };

function issuesOf(env: Record<string, string>): readonly string[] {
  try {
    parseEnv(env);
  } catch (error) {
    if (error instanceof ConfigError) return error.issues;
    throw error;
  }
  throw new Error('expected parseEnv to throw');
}

describe('parseEnv', () => {
  it('applies defaults when only the required variables are set', () => {
    expect(parseEnv(minimal)).toEqual({
      nodeEnv: 'development',
      port: 4000,
      log: { level: 'info', pretty: false },
      redis: { url: minimal.REDIS_URL },
      http: { trustProxy: false, bodyLimit: '100kb' },
      rateLimit: { windowSeconds: 60, maxRequests: 300 },
    });
  });

  it('coerces numbers and booleans from strings', () => {
    const config = parseEnv({
      ...minimal,
      PORT: '4100',
      LOG_PRETTY: 'true',
      RATE_LIMIT_WINDOW_SECONDS: '10',
      RATE_LIMIT_MAX_REQUESTS: '5',
    });
    expect(config.port).toBe(4100);
    expect(config.log.pretty).toBe(true);
    expect(config.rateLimit).toEqual({ windowSeconds: 10, maxRequests: 5 });
  });

  it('treats empty variables as unset', () => {
    expect(parseEnv({ ...minimal, LOG_LEVEL: '', PORT: '' }).port).toBe(4000);
  });

  it.each([
    ['false', false],
    ['true', true],
    ['2', 2],
    ['loopback, uniquelocal', ['loopback', 'uniquelocal']],
  ])('parses TRUST_PROXY=%j', (raw, expected) => {
    expect(parseEnv({ ...minimal, TRUST_PROXY: raw }).http.trustProxy).toEqual(expected);
  });

  it('requires REDIS_URL', () => {
    expect(issuesOf({})).toEqual([expect.stringMatching(/^REDIS_URL: /)]);
  });

  it.each([
    ['PORT', '70000'],
    ['PORT', 'abc'],
    ['LOG_LEVEL', 'verbose'],
    ['LOG_PRETTY', 'yes'],
    ['NODE_ENV', 'staging'],
    ['BODY_LIMIT', '10gb'],
    ['REDIS_URL', 'http://localhost:6379'],
  ])('rejects %s=%j', (name, value) => {
    expect(issuesOf({ ...minimal, [name]: value })).toEqual([
      expect.stringMatching(new RegExp(`^${name}: `)),
    ]);
  });

  it('reports every invalid variable at once', () => {
    expect(issuesOf({ PORT: '0', LOG_LEVEL: 'loud' })).toHaveLength(3);
  });

  it('never echoes values, which may be secrets, in error messages', () => {
    const secret = 'super-secret-password-123';
    const issues = issuesOf({ REDIS_URL: `http://user:${secret}@host` });
    expect(issues.join('\n')).not.toContain(secret);
    expect(new ConfigError(issues).message).not.toContain(secret);
  });
});
