// Background worker: `node dist/worker.js`. Same image and configuration as the API, plus the
// worker settings (src/config/env.ts parseWorkerEnv). Stops gracefully on SIGTERM.
import { NestFactory } from '@nestjs/core';
import { Logger } from 'nestjs-pino';

import { ConfigError, parseWorkerEnv, type WorkerConfig } from './config/env.js';
import { WorkerModule } from './jobs/worker.module.js';

function loadConfig(): WorkerConfig {
  try {
    return parseWorkerEnv(process.env);
  } catch (error) {
    if (error instanceof ConfigError) {
      process.stderr.write(`${error.message}\n`);
      process.exit(1);
    }
    throw error;
  }
}

const app = await NestFactory.createApplicationContext(WorkerModule.register(loadConfig()), {
  bufferLogs: true,
});
app.useLogger(app.get(Logger));
app.enableShutdownHooks();
await app.init();
