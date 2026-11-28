import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Logger } from 'nestjs-pino';

import { AppModule } from './app.module.js';
import { configureApp } from './app.setup.js';
import { ConfigError, parseEnv, type AppConfig } from './config/env.js';
import { createOpenApiDocument, setupOpenApi } from './openapi/openapi.js';

function loadConfig(): AppConfig {
  try {
    return parseEnv(process.env);
  } catch (error) {
    if (error instanceof ConfigError) {
      process.stderr.write(`${error.message}\n`);
      process.exit(1);
    }
    throw error;
  }
}

const config = loadConfig();
const app = await NestFactory.create<NestExpressApplication>(AppModule.register(config), {
  bufferLogs: true,
  bodyParser: false,
});
app.useLogger(app.get(Logger));
configureApp(app, config);
setupOpenApi(app, createOpenApiDocument(app));
app.enableShutdownHooks();
await app.listen(config.port, '0.0.0.0');
