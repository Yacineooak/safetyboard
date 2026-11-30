import 'server-only';

import { z } from '@/lib/zod';

const httpUrl = (description: string) =>
  z.url({ protocol: /^https?$/, error: `Must be an http:// or https:// URL (${description})` });

const withoutTrailingSlash = (value: string) => value.replace(/\/+$/, '');

const serverEnvSchema = z.object({
  /** The origin browsers use for this app: redirect URIs and CSRF origin checks. */
  APP_ORIGIN: httpUrl('the origin browsers use').transform((value) => new URL(value).origin),
  /** Where the server reaches the API (Server Components and the BFF proxy). */
  API_INTERNAL_URL: httpUrl('the API base URL').transform(withoutTrailingSlash),
  /** The issuer browsers see, exactly as in tokens' `iss`. */
  OIDC_ISSUER: httpUrl('the token issuer').transform(withoutTrailingSlash),
  /** The same server on the server's own network, when it differs (compose: keycloak:8080). */
  OIDC_INTERNAL_URL: httpUrl('the back-channel origin')
    .transform((value) => new URL(value).origin)
    .optional(),
  OIDC_CLIENT_ID: z.string().min(1).default('safetyboard-web'),
  OIDC_CLIENT_SECRET: z.string().min(1),
  /** Seals the session and sign-in cookies. 32 characters at least. */
  SESSION_SECRET: z.string().min(32, 'Must be at least 32 characters'),
  /** The longest a session lasts, refreshes included (Keycloak's SSO maximum: 10 hours). */
  SESSION_MAX_AGE_SECONDS: z.coerce.number().int().min(300).max(604_800).default(36_000),
  /**
   * How many proxies in front of this app append to `X-Forwarded-For` (1 behind the reference
   * load balancer). 0, the default, means browsers connect directly: their header is theirs to
   * write, so no address is passed on to the API.
   */
  TRUSTED_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;

export class ServerEnvError extends Error {}

/** Validates the variables, naming the invalid ones but never echoing a value. */
export function parseServerEnv(env: Readonly<Record<string, string | undefined>>): ServerEnv {
  // Empty variables count as unset, so `FOO=` falls back to the default.
  const present = Object.fromEntries(Object.entries(env).filter(([, value]) => value !== ''));
  const result = serverEnvSchema.safeParse(present);
  if (!result.success) {
    const problems = result.error.issues.map(
      (issue) => `${issue.path.join('.')}: ${issue.message}`,
    );
    throw new ServerEnvError(`Invalid web server environment:\n  ${problems.join('\n  ')}`);
  }
  return result.data;
}

let cached: ServerEnv | undefined;

/**
 * Read at request time, never at import: `next build` runs without these variables, and the
 * container gets them only when it starts.
 */
export function serverEnv(): ServerEnv {
  cached ??= parseServerEnv(process.env);
  return cached;
}
