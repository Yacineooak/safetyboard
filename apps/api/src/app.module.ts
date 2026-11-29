import { type DynamicModule, Module } from '@nestjs/common';
import { APP_FILTER, APP_PIPE } from '@nestjs/core';
import type { DestinationStream } from 'pino';

import { LoggingModule } from './common/logging/logging.module.js';
import { ProblemDetailsFilter } from './common/problem/problem-details.filter.js';
import { ProblemValidationPipe } from './common/problem/problem-validation.pipe.js';
import { ConfigModule } from './config/config.module.js';
import type { AppConfig } from './config/env.js';
import { DatabaseModule } from './db/database.module.js';
import { HealthModule } from './health/health.module.js';
import { RedisModule } from './redis/redis.module.js';
import { TenancyModule } from './tenancy/tenancy.module.js';
import { ThrottlingModule } from './throttling/throttling.module.js';

export interface AppModuleOptions {
  /** Where log lines are written; defaults to stdout. Tests pass a capture stream. */
  readonly logDestination?: DestinationStream;
}

@Module({})
export class AppModule {
  static register(config: AppConfig, options: AppModuleOptions = {}): DynamicModule {
    return {
      module: AppModule,
      imports: [
        ConfigModule.forRoot(config),
        LoggingModule.forRoot(options.logDestination),
        RedisModule,
        DatabaseModule,
        TenancyModule,
        ThrottlingModule,
        HealthModule,
      ],
      providers: [
        { provide: APP_FILTER, useClass: ProblemDetailsFilter },
        { provide: APP_PIPE, useClass: ProblemValidationPipe },
      ],
    };
  }
}
