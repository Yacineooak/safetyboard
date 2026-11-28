import { VersioningType } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';

import { requestIdMiddleware } from './common/http/request-id.js';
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
  app.use(requestIdMiddleware);
  app.useBodyParser('json', { limit: config.http.bodyLimit });
  app.setGlobalPrefix('api');
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
}
