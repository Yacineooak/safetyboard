import { VersioningType } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';

import { REQUEST_ID_HEADER, requestIdMiddleware } from './common/http/request-id.js';
import { securityHeadersMiddleware } from './common/http/security-headers.js';
import type { AppConfig } from './config/env.js';

/**
 * Applies HTTP conventions shared by the server, the tests and the OpenAPI export. The app must
 * be created with `bodyParser: false`, so the request id middleware runs before body parsing.
 * Body-parser failures still reach the global problem filter: Nest's Express adapter wraps them
 * in an `HttpException` whose `cause` is the original error.
 */
export function configureApp(app: NestExpressApplication, config: AppConfig): void {
  app.disable('x-powered-by');
  app.set('trust proxy', config.http.trustProxy);
  app.use(securityHeadersMiddleware);
  app.use(requestIdMiddleware);
  // Off unless origins are listed: an exact allowlist, never a wildcard, no cookies (the API
  // takes bearer tokens only).
  if (config.http.corsAllowedOrigins.length > 0) {
    app.enableCors({
      origin: [...config.http.corsAllowedOrigins],
      credentials: false,
      methods: ['GET', 'POST', 'PATCH', 'DELETE'],
      allowedHeaders: ['authorization', 'content-type', 'idempotency-key', REQUEST_ID_HEADER],
      exposedHeaders: [REQUEST_ID_HEADER, 'location', 'retry-after'],
      maxAge: 600,
    });
  }
  app.useBodyParser('json', { limit: config.http.bodyLimit });
  app.setGlobalPrefix('api');
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
}
