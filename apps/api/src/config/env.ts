import { z } from 'zod';

const booleanString = z.enum(['true', 'false']).transform((value) => value === 'true');

/**
 * Express `trust proxy` setting: `false`, `true`, a hop count, or a comma-separated list of
 * addresses/subnets/names (`loopback`, `linklocal`, `uniquelocal`). Decides which hop's
 * address becomes `req.ip`, which per-IP rate limiting keys on.
 */
export type TrustProxy = boolean | number | string[];

function parseTrustProxy(raw: string): TrustProxy {
  if (raw === 'false') return false;
  if (raw === 'true') return true;
  if (/^\d+$/.test(raw)) return Number(raw);
  return raw
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

// TLS and other driver settings travel in the URL (for example `?sslmode=verify-full`).
const postgresUrl = z.url({
  protocol: /^postgres(ql)?$/,
  error: 'Must be a postgres:// or postgresql:// URL',
});

/** An origin exactly as browsers send it: scheme, host and optional port; no path, no `*`. */
function isOrigin(value: string): boolean {
  // URL parsing accepts `*` in a host name; a wildcard is never an exact origin.
  if (value.includes('*')) return false;
  try {
    const url = new URL(value);
    return (url.protocol === 'https:' || url.protocol === 'http:') && url.origin === value;
  } catch {
    return false;
  }
}

const originList = z
  .string()
  .transform((raw) =>
    raw
      .split(',')
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0),
  )
  .refine((origins) => origins.every(isOrigin), {
    error:
      'Must be a comma-separated list of origins such as https://app.example.com (no path, no *)',
  });

const httpUrl = (description: string) =>
  z.url({ protocol: /^https?$/, error: `Must be an http:// or https:// URL (${description})` });

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65_535).default(4000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  LOG_PRETTY: booleanString.default(false),
  // The runtime role (safetyboard_app): never the schema owner, never a superuser.
  DATABASE_URL: postgresUrl,
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
  DATABASE_STATEMENT_TIMEOUT_MS: z.coerce.number().int().min(100).max(300_000).default(10_000),
  REDIS_URL: z.url({ protocol: /^rediss?$/, error: 'Must be a redis:// or rediss:// URL' }),
  TRUST_PROXY: z.string().default('false').transform(parseTrustProxy),
  BODY_LIMIT: z
    .string()
    .regex(/^\d+(kb|mb)$/, 'Must look like 100kb or 1mb')
    .default('100kb'),
  RATE_LIMIT_WINDOW_SECONDS: z.coerce.number().int().positive().default(60),
  RATE_LIMIT_IP_MAX_REQUESTS: z.coerce.number().int().positive().default(300),
  RATE_LIMIT_USER_MAX_REQUESTS: z.coerce.number().int().positive().default(120),
  // Browser origins allowed to call the API directly (CORS). None by default: the web app is a
  // BFF and calls the API from its server, so no browser needs to.
  CORS_ALLOWED_ORIGINS: originList.default([]),
  // Compared exactly with the token's `iss`: no trailing slash for a Keycloak realm.
  AUTH_ISSUER: httpUrl('the realm issuer'),
  AUTH_AUDIENCE: z.string().min(1).default('safetyboard-api'),
  // Where the signing keys are fetched. Defaults to the Keycloak certs endpoint of the issuer;
  // set it when the API reaches Keycloak on another host than browsers do (back-channel).
  AUTH_JWKS_URL: httpUrl('the JWKS endpoint').optional(),
  AUTH_CLOCK_TOLERANCE_SECONDS: z.coerce.number().int().min(0).max(60).default(5),
  RATE_LIMIT_EXPORT_MAX_REQUESTS: z.coerce.number().int().positive().default(5),
  RATE_LIMIT_UPLOAD_MAX_REQUESTS: z.coerce.number().int().positive().default(20),
  // S3-compatible object storage (RustFS locally, ADR-0002), reached by the API at S3_ENDPOINT.
  S3_ENDPOINT: httpUrl('the S3 API'),
  // The address browsers use for presigned URLs, when it differs (http://localhost:9000 while
  // the API uses http://storage:9000). The host is part of the signature, so it must be exact.
  S3_PUBLIC_ENDPOINT: httpUrl('the S3 API as browsers reach it').optional(),
  S3_REGION: z.string().min(1).default('us-east-1'),
  S3_ACCESS_KEY_ID: z.string().min(1),
  S3_SECRET_ACCESS_KEY: z.string().min(1),
  S3_FORCE_PATH_STYLE: booleanString.default(true),
  S3_ATTACHMENTS_BUCKET: z.string().min(3).max(63).default('safetyboard-attachments'),
  S3_EXPORTS_BUCKET: z.string().min(3).max(63).default('safetyboard-exports'),
  ATTACHMENT_URL_TTL_SECONDS: z.coerce.number().int().min(1).max(3600).default(300),
  EXPORT_URL_TTL_SECONDS: z.coerce.number().int().min(1).max(86_400).default(900),
});

export interface AppConfig {
  readonly nodeEnv: 'development' | 'test' | 'production';
  readonly port: number;
  readonly log: {
    readonly level: z.infer<typeof envSchema>['LOG_LEVEL'];
    readonly pretty: boolean;
  };
  readonly database: {
    readonly url: string;
    readonly poolMax: number;
    readonly statementTimeoutMs: number;
  };
  readonly redis: { readonly url: string };
  readonly http: {
    readonly trustProxy: TrustProxy;
    readonly bodyLimit: string;
    /** Exact origins allowed by CORS; empty means no cross-origin browser access. */
    readonly corsAllowedOrigins: readonly string[];
  };
  readonly rateLimit: {
    readonly windowSeconds: number;
    /** Per client IP, for every request including unauthenticated ones. */
    readonly ipMaxRequests: number;
    /** Per authenticated user (`tenant_id` + `sub`). */
    readonly userMaxRequests: number;
    /** Per user, on export routes only, on top of the other two. */
    readonly exportMaxRequests: number;
    /** Per user, on upload routes only, on top of the IP and user limits. */
    readonly uploadMaxRequests: number;
  };
  readonly storage: {
    readonly endpoint: string;
    readonly publicEndpoint: string;
    readonly region: string;
    readonly accessKeyId: string;
    readonly secretAccessKey: string;
    readonly forcePathStyle: boolean;
    readonly attachmentsBucket: string;
    readonly exportsBucket: string;
    readonly attachmentUrlTtlSeconds: number;
    readonly exportUrlTtlSeconds: number;
  };
  readonly auth: {
    readonly issuer: string;
    readonly audience: string;
    readonly jwksUrl: string;
    readonly clockToleranceSeconds: number;
  };
}

/** Thrown when the environment is invalid. Issues name variables, never their values. */
export class ConfigError extends Error {
  constructor(readonly issues: readonly string[]) {
    super(`Invalid configuration:\n${issues.map((issue) => `  - ${issue}`).join('\n')}`);
    this.name = 'ConfigError';
  }
}

type Env = Readonly<Record<string, string | undefined>>;

function validate<Schema extends z.ZodType>(schema: Schema, env: Env): z.infer<Schema> {
  // Treat empty variables as unset, so `FOO=` falls back to the default instead of failing.
  const present = Object.fromEntries(
    Object.entries(env).filter(([, value]) => value !== undefined && value !== ''),
  );
  const result = schema.safeParse(present);
  if (!result.success) {
    throw new ConfigError(
      result.error.issues.map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`),
    );
  }
  return result.data;
}

/** Validates the process environment once at startup and returns typed configuration. */
export function parseEnv(env: Env): AppConfig {
  const e = validate(envSchema, env);
  return {
    nodeEnv: e.NODE_ENV,
    port: e.PORT,
    log: { level: e.LOG_LEVEL, pretty: e.LOG_PRETTY },
    database: {
      url: e.DATABASE_URL,
      poolMax: e.DATABASE_POOL_MAX,
      statementTimeoutMs: e.DATABASE_STATEMENT_TIMEOUT_MS,
    },
    redis: { url: e.REDIS_URL },
    http: {
      trustProxy: e.TRUST_PROXY,
      bodyLimit: e.BODY_LIMIT,
      corsAllowedOrigins: e.CORS_ALLOWED_ORIGINS,
    },
    rateLimit: {
      windowSeconds: e.RATE_LIMIT_WINDOW_SECONDS,
      ipMaxRequests: e.RATE_LIMIT_IP_MAX_REQUESTS,
      userMaxRequests: e.RATE_LIMIT_USER_MAX_REQUESTS,
      exportMaxRequests: e.RATE_LIMIT_EXPORT_MAX_REQUESTS,
      uploadMaxRequests: e.RATE_LIMIT_UPLOAD_MAX_REQUESTS,
    },
    storage: {
      endpoint: e.S3_ENDPOINT,
      publicEndpoint: e.S3_PUBLIC_ENDPOINT ?? e.S3_ENDPOINT,
      region: e.S3_REGION,
      accessKeyId: e.S3_ACCESS_KEY_ID,
      secretAccessKey: e.S3_SECRET_ACCESS_KEY,
      forcePathStyle: e.S3_FORCE_PATH_STYLE,
      attachmentsBucket: e.S3_ATTACHMENTS_BUCKET,
      exportsBucket: e.S3_EXPORTS_BUCKET,
      attachmentUrlTtlSeconds: e.ATTACHMENT_URL_TTL_SECONDS,
      exportUrlTtlSeconds: e.EXPORT_URL_TTL_SECONDS,
    },
    auth: {
      issuer: e.AUTH_ISSUER,
      audience: e.AUTH_AUDIENCE,
      jwksUrl: e.AUTH_JWKS_URL ?? `${e.AUTH_ISSUER}/protocol/openid-connect/certs`,
      clockToleranceSeconds: e.AUTH_CLOCK_TOLERANCE_SECONDS,
    },
  };
}

// Five-field cron expressions (minute hour day month weekday), as BullMQ job schedulers take.
const cron = z.string().regex(/^(\S+\s+){4}\S+$/, 'Must be a cron expression with five fields');

const workerEnvSchema = z.object({
  // The worker sends overdue reminders; Mailpit catches them locally (smtp://mailpit:1025).
  SMTP_URL: z.url({ protocol: /^smtps?$/, error: 'Must be an smtp:// or smtps:// URL' }),
  MAIL_FROM: z.string().min(3).default('SafetyBoard <no-reply@safetyboard.example>'),
  JOBS_TIMEZONE: z.string().min(1).default('UTC'),
  KPI_CRON: cron.default('0 2 * * *'),
  REMINDERS_CRON: cron.default('0 7 * * *'),
  MAINTENANCE_CRON: cron.default('30 3 * * *'),
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(32).default(4),
  // A local health endpoint for the container healthcheck; never published. 0 picks a free
  // port (tests).
  WORKER_HEALTH_PORT: z.coerce.number().int().min(0).max(65_535).default(4001),
});

/** The API's configuration plus what only the worker needs. */
export interface WorkerConfig extends AppConfig {
  readonly mail: { readonly url: string; readonly from: string };
  readonly schedules: {
    readonly timezone: string;
    readonly kpi: string;
    readonly reminders: string;
    readonly maintenance: string;
  };
  readonly worker: { readonly concurrency: number; readonly healthPort: number };
}

/** Validates the environment of the worker process (`node dist/worker.js`). */
export function parseWorkerEnv(env: Env): WorkerConfig {
  const app = parseEnv(env);
  const w = validate(workerEnvSchema, env);
  return {
    ...app,
    mail: { url: w.SMTP_URL, from: w.MAIL_FROM },
    schedules: {
      timezone: w.JOBS_TIMEZONE,
      kpi: w.KPI_CRON,
      reminders: w.REMINDERS_CRON,
      maintenance: w.MAINTENANCE_CRON,
    },
    worker: { concurrency: w.WORKER_CONCURRENCY, healthPort: w.WORKER_HEALTH_PORT },
  };
}

const databaseAdminEnvSchema = z.object({
  // The schema owner (safetyboard_owner). Only `db:migrate` and `db:seed` read it: the API
  // ignores it, and in the compose stack only the one-shot db-init container is given it.
  DATABASE_OWNER_URL: postgresUrl,
});

/** Configuration of the `db:migrate` and `db:seed` commands. */
export interface DatabaseAdminConfig {
  readonly ownerUrl: string;
}

/** Validates the environment of the database administration commands. */
export function parseDatabaseAdminEnv(env: Env): DatabaseAdminConfig {
  return { ownerUrl: validate(databaseAdminEnvSchema, env).DATABASE_OWNER_URL };
}
