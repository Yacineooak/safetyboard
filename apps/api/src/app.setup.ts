import { type INestApplication, VersioningType } from '@nestjs/common';

/**
 * Applies routing conventions shared by the real server and the HTTP tests,
 * so tests exercise exactly the URLs clients call: /api/v1/...
 */
export function configureApp(app: INestApplication): void {
  app.setGlobalPrefix('api');
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
}
