// Writes the OpenAPI document to a file without starting the server or touching Redis/Postgres.
// Usage: node dist/openapi/export-openapi.js <output.json>   (see `pnpm openapi:generate`)
import { writeFile } from 'node:fs/promises';

import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';

import { AppModule } from '../app.module.js';
import { configureApp } from '../app.setup.js';
import { parseEnv } from '../config/env.js';
import { createOpenApiDocument } from './openapi.js';

const output = process.argv[2];
if (output === undefined) {
  process.stderr.write('usage: export-openapi <output.json>\n');
  process.exit(2);
}

// The clients and the key set connect lazily, so these addresses are never contacted.
const config = parseEnv({
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  DATABASE_URL: 'postgres://127.0.0.1:5432/safetyboard',
  REDIS_URL: 'redis://127.0.0.1:6379',
  AUTH_ISSUER: 'http://127.0.0.1:8080/realms/safetyboard',
  S3_ENDPOINT: 'http://127.0.0.1:9000',
  S3_ACCESS_KEY_ID: 'export-only',
  S3_SECRET_ACCESS_KEY: 'export-only',
});
const app = await NestFactory.create<NestExpressApplication>(AppModule.register(config), {
  logger: false,
  bodyParser: false,
});
configureApp(app, config);
await writeFile(output, `${JSON.stringify(createOpenApiDocument(app), null, 2)}\n`);
await app.close();
process.stdout.write(`OpenAPI document written to ${output}\n`);
