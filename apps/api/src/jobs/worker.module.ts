import { type DynamicModule, Module } from '@nestjs/common';
import type { DestinationStream } from 'pino';

import { LoggingModule } from '../common/logging/logging.module.js';
import { ConfigModule } from '../config/config.module.js';
import type { WorkerConfig } from '../config/env.js';
import { DatabaseModule } from '../db/database.module.js';
import { ExportBuilder } from '../exports/export-builder.js';
import { Mailer } from '../notifications/mailer.js';
import { RedisModule } from '../redis/redis.module.js';
import { StorageModule } from '../storage/storage.module.js';
import { TenancyModule } from '../tenancy/tenancy.module.js';
import { JobProcessors } from './job-processors.js';
import { JobRunner } from './job-runner.js';
import { JobsModule } from './jobs.module.js';
import { TenantDirectory } from './tenant-directory.js';
import { WorkerHealth } from './worker-health.js';

/**
 * The worker process (`node dist/worker.js`): no HTTP server, no authentication. It shares the
 * API's configuration, database role and tenancy layer, and adds mail and schedules.
 */
@Module({})
export class WorkerModule {
  static register(
    config: WorkerConfig,
    options: { readonly logDestination?: DestinationStream } = {},
  ): DynamicModule {
    return {
      module: WorkerModule,
      imports: [
        ConfigModule.forRoot(config),
        LoggingModule.forRoot(options.logDestination, 'safetyboard-worker'),
        RedisModule,
        DatabaseModule,
        TenancyModule,
        StorageModule,
        JobsModule,
      ],
      providers: [TenantDirectory, Mailer, ExportBuilder, JobProcessors, JobRunner, WorkerHealth],
      exports: [JobRunner],
    };
  }
}
