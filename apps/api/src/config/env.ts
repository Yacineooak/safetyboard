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
  RATE_LIMIT_MAX_REQUESTS: z.coerce.number().int().positive().default(300),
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
  readonly http: { readonly trustProxy: TrustProxy; readonly bodyLimit: string };
  readonly rateLimit: { readonly windowSeconds: number; readonly maxRequests: number };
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
    http: { trustProxy: e.TRUST_PROXY, bodyLimit: e.BODY_LIMIT },
    rateLimit: {
      windowSeconds: e.RATE_LIMIT_WINDOW_SECONDS,
      maxRequests: e.RATE_LIMIT_MAX_REQUESTS,
    },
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
