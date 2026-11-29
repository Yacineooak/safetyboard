import { describe, expect, it } from 'vitest';

import { ConfigError, parseDatabaseAdminEnv, parseEnv, parseWorkerEnv } from './env.js';

const ISSUER = 'http://localhost:8080/realms/safetyboard';

const minimal = {
  DATABASE_URL: 'postgres://safetyboard_app:pw@localhost:5433/safetyboard',
  REDIS_URL: 'redis://default:pw@localhost:6379/0',
  AUTH_ISSUER: ISSUER,
  S3_ENDPOINT: 'http://storage:9000',
  S3_ACCESS_KEY_ID: 'access',
  S3_SECRET_ACCESS_KEY: 'secret',
};

function issuesOf(
  env: Record<string, string>,
  parse: (env: Record<string, string>) => unknown = parseEnv,
): readonly string[] {
  try {
    parse(env);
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
      database: { url: minimal.DATABASE_URL, poolMax: 10, statementTimeoutMs: 10_000 },
      redis: { url: minimal.REDIS_URL },
      http: { trustProxy: false, bodyLimit: '100kb', corsAllowedOrigins: [] },
      rateLimit: {
        windowSeconds: 60,
        ipMaxRequests: 300,
        userMaxRequests: 120,
        exportMaxRequests: 5,
        uploadMaxRequests: 20,
      },
      storage: {
        endpoint: 'http://storage:9000',
        publicEndpoint: 'http://storage:9000',
        region: 'us-east-1',
        accessKeyId: 'access',
        secretAccessKey: 'secret',
        forcePathStyle: true,
        attachmentsBucket: 'safetyboard-attachments',
        exportsBucket: 'safetyboard-exports',
        attachmentUrlTtlSeconds: 300,
        exportUrlTtlSeconds: 900,
      },
      auth: {
        issuer: ISSUER,
        audience: 'safetyboard-api',
        jwksUrl: `${ISSUER}/protocol/openid-connect/certs`,
        clockToleranceSeconds: 5,
      },
    });
  });

  it('fetches signing keys from AUTH_JWKS_URL when set (back-channel host)', () => {
    const jwksUrl = 'http://keycloak:8080/realms/safetyboard/protocol/openid-connect/certs';
    const config = parseEnv({ ...minimal, AUTH_JWKS_URL: jwksUrl, AUTH_AUDIENCE: 'other-api' });
    expect(config.auth).toEqual({
      issuer: ISSUER,
      audience: 'other-api',
      jwksUrl,
      clockToleranceSeconds: 5,
    });
  });

  it('coerces numbers and booleans from strings', () => {
    const config = parseEnv({
      ...minimal,
      PORT: '4100',
      LOG_PRETTY: 'true',
      RATE_LIMIT_WINDOW_SECONDS: '10',
      RATE_LIMIT_IP_MAX_REQUESTS: '5',
      RATE_LIMIT_USER_MAX_REQUESTS: '3',
      RATE_LIMIT_UPLOAD_MAX_REQUESTS: '7',
      AUTH_CLOCK_TOLERANCE_SECONDS: '0',
      DATABASE_POOL_MAX: '4',
      DATABASE_STATEMENT_TIMEOUT_MS: '2500',
    });
    expect(config.port).toBe(4100);
    expect(config.database).toMatchObject({ poolMax: 4, statementTimeoutMs: 2500 });
    expect(config.log.pretty).toBe(true);
    expect(config.rateLimit).toEqual({
      windowSeconds: 10,
      ipMaxRequests: 5,
      userMaxRequests: 3,
      exportMaxRequests: 5,
      uploadMaxRequests: 7,
    });
    expect(config.auth.clockToleranceSeconds).toBe(0);
  });

  it('reads the CORS allowlist as exact origins', () => {
    const config = parseEnv({
      ...minimal,
      CORS_ALLOWED_ORIGINS: 'https://app.example.com, http://localhost:5173',
    });
    expect(config.http.corsAllowedOrigins).toEqual([
      'https://app.example.com',
      'http://localhost:5173',
    ]);
  });

  it.each([
    '*',
    'https://*.example.com',
    'https://app.example.com/',
    'https://app.example.com/x',
    'app.example.com',
    'ftp://files.example.com',
  ])('refuses %s in the CORS allowlist: only exact origins, never a wildcard', (entry) => {
    expect(() =>
      parseEnv({ ...minimal, CORS_ALLOWED_ORIGINS: `https://ok.example.com,${entry}` }),
    ).toThrow(/CORS_ALLOWED_ORIGINS: Must be a comma-separated list of origins/);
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

  it('requires the database, Redis, issuer and storage settings', () => {
    expect(issuesOf({})).toEqual([
      expect.stringMatching(/^DATABASE_URL: /),
      expect.stringMatching(/^REDIS_URL: /),
      expect.stringMatching(/^AUTH_ISSUER: /),
      expect.stringMatching(/^S3_ENDPOINT: /),
      expect.stringMatching(/^S3_ACCESS_KEY_ID: /),
      expect.stringMatching(/^S3_SECRET_ACCESS_KEY: /),
    ]);
  });

  it('signs download URLs for the public storage address when it differs', () => {
    const config = parseEnv({
      ...minimal,
      S3_PUBLIC_ENDPOINT: 'http://localhost:9000',
      S3_FORCE_PATH_STYLE: 'false',
      ATTACHMENT_URL_TTL_SECONDS: '60',
    });
    expect(config.storage).toMatchObject({
      endpoint: 'http://storage:9000',
      publicEndpoint: 'http://localhost:9000',
      forcePathStyle: false,
      attachmentUrlTtlSeconds: 60,
    });
  });

  it('accepts postgresql:// URLs with driver options', () => {
    const url = 'postgresql://app:pw@db.internal:5432/safetyboard?sslmode=verify-full';
    expect(parseEnv({ ...minimal, DATABASE_URL: url }).database.url).toBe(url);
  });

  it.each([
    ['PORT', '70000'],
    ['PORT', 'abc'],
    ['LOG_LEVEL', 'verbose'],
    ['LOG_PRETTY', 'yes'],
    ['NODE_ENV', 'staging'],
    ['BODY_LIMIT', '10gb'],
    ['REDIS_URL', 'http://localhost:6379'],
    ['DATABASE_URL', 'mysql://localhost/safetyboard'],
    ['DATABASE_POOL_MAX', '0'],
    ['DATABASE_STATEMENT_TIMEOUT_MS', '10'],
    ['RATE_LIMIT_USER_MAX_REQUESTS', '0'],
    ['AUTH_ISSUER', 'keycloak/realms/safetyboard'],
    ['AUTH_ISSUER', 'ftp://keycloak/realms/safetyboard'],
    ['AUTH_JWKS_URL', 'file:///etc/jwks.json'],
    ['AUTH_CLOCK_TOLERANCE_SECONDS', '120'],
    ['S3_ENDPOINT', 's3.example.com'],
    ['ATTACHMENT_URL_TTL_SECONDS', '0'],
    ['EXPORT_URL_TTL_SECONDS', '100000'],
  ])('rejects %s=%j', (name, value) => {
    expect(issuesOf({ ...minimal, [name]: value })).toEqual([
      expect.stringMatching(new RegExp(`^${name}: `)),
    ]);
  });

  it('reports every invalid variable at once', () => {
    expect(issuesOf({ PORT: '0', LOG_LEVEL: 'loud' })).toHaveLength(8);
  });

  it('never echoes values, which may be secrets, in error messages', () => {
    const secret = 'super-secret-password-123';
    const issues = issuesOf({
      DATABASE_URL: `mysql://user:${secret}@host`,
      REDIS_URL: `http://user:${secret}@host`,
    });
    expect(issues.join('\n')).not.toContain(secret);
    expect(new ConfigError(issues).message).not.toContain(secret);
  });
});

describe('parseWorkerEnv', () => {
  it('adds mail and schedules to the API settings, with nightly defaults in UTC', () => {
    const config = parseWorkerEnv({ ...minimal, SMTP_URL: 'smtp://mailpit:1025' });
    expect(config.mail).toEqual({
      url: 'smtp://mailpit:1025',
      from: 'SafetyBoard <no-reply@safetyboard.example>',
    });
    expect(config.schedules).toEqual({
      timezone: 'UTC',
      kpi: '0 2 * * *',
      reminders: '0 7 * * *',
      maintenance: '30 3 * * *',
    });
    expect(config.worker).toEqual({ concurrency: 4, healthPort: 4001 });
    expect(config.database.url).toBe(minimal.DATABASE_URL);
  });

  it('requires an SMTP URL and five-field cron expressions', () => {
    expect(issuesOf(minimal, parseWorkerEnv)).toEqual([expect.stringMatching(/^SMTP_URL: /)]);
    expect(
      issuesOf({ ...minimal, SMTP_URL: 'smtp://m:1025', KPI_CRON: 'nightly' }, parseWorkerEnv),
    ).toEqual([expect.stringMatching(/^KPI_CRON: /)]);
    expect(issuesOf({ ...minimal, SMTP_URL: 'http://m:1025' }, parseWorkerEnv)).toEqual([
      expect.stringMatching(/^SMTP_URL: /),
    ]);
  });
});

describe('parseDatabaseAdminEnv', () => {
  it('reads the owner URL used by db:migrate and db:seed', () => {
    const ownerUrl = 'postgres://safetyboard_owner:pw@localhost:5433/safetyboard';
    expect(parseDatabaseAdminEnv({ DATABASE_OWNER_URL: ownerUrl })).toEqual({ ownerUrl });
  });

  it('requires a postgres URL and never echoes it', () => {
    const issues = issuesOf(
      { DATABASE_OWNER_URL: 'http://owner:hunter2@db' },
      parseDatabaseAdminEnv,
    );
    expect(issues).toEqual([expect.stringMatching(/^DATABASE_OWNER_URL: /)]);
    expect(issues.join('\n')).not.toContain('hunter2');
    expect(issuesOf({}, parseDatabaseAdminEnv)).toHaveLength(1);
  });

  it('ignores the runtime variables, so one .env file can serve both', () => {
    expect(() =>
      parseDatabaseAdminEnv({
        ...minimal,
        DATABASE_OWNER_URL: 'postgres://o:pw@localhost:5433/safetyboard',
      }),
    ).not.toThrow();
  });
});
