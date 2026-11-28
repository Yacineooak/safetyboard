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

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65_535).default(4000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  LOG_PRETTY: booleanString.default(false),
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

/** Validates the process environment once at startup and returns typed configuration. */
export function parseEnv(env: Readonly<Record<string, string | undefined>>): AppConfig {
  // Treat empty variables as unset, so `FOO=` falls back to the default instead of failing.
  const present = Object.fromEntries(
    Object.entries(env).filter(([, value]) => value !== undefined && value !== ''),
  );
  const result = envSchema.safeParse(present);
  if (!result.success) {
    throw new ConfigError(
      result.error.issues.map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`),
    );
  }
  const e = result.data;
  return {
    nodeEnv: e.NODE_ENV,
    port: e.PORT,
    log: { level: e.LOG_LEVEL, pretty: e.LOG_PRETTY },
    redis: { url: e.REDIS_URL },
    http: { trustProxy: e.TRUST_PROXY, bodyLimit: e.BODY_LIMIT },
    rateLimit: {
      windowSeconds: e.RATE_LIMIT_WINDOW_SECONDS,
      maxRequests: e.RATE_LIMIT_MAX_REQUESTS,
    },
  };
}
