import { type DynamicModule, Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_PIPE } from '@nestjs/core';
import type { DestinationStream } from 'pino';

import { ActionsModule } from './actions/actions.module.js';
import { AttachmentsModule } from './attachments/attachments.module.js';
import { AuthModule } from './auth/auth.module.js';
import { AuthenticationGuard } from './auth/authentication.guard.js';
import { AuthorizationGuard } from './auth/authorization.guard.js';
import { LoggingModule } from './common/logging/logging.module.js';
import { ProblemDetailsFilter } from './common/problem/problem-details.filter.js';
import { ProblemValidationPipe } from './common/problem/problem-validation.pipe.js';
import { ConfigModule } from './config/config.module.js';
import type { AppConfig } from './config/env.js';
import { DatabaseModule } from './db/database.module.js';
import { EventsModule } from './events/events.module.js';
import { ExportsModule } from './exports/exports.module.js';
import { HealthModule } from './health/health.module.js';
import { IncidentsModule } from './incidents/incidents.module.js';
import { JobsModule } from './jobs/jobs.module.js';
import { KpiModule } from './kpi/kpi.controller.js';
import { RedisModule } from './redis/redis.module.js';
import { SitesModule } from './sites/sites.module.js';
import { StorageModule } from './storage/storage.module.js';
import { TenancyModule } from './tenancy/tenancy.module.js';
import { RequestThrottlerGuard } from './throttling/request-throttler.guard.js';
import { ThrottlingModule } from './throttling/throttling.module.js';
import { UsersModule } from './users/users.module.js';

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
        AuthModule,
        HealthModule,
        UsersModule,
        SitesModule,
        IncidentsModule,
        ActionsModule,
        StorageModule,
        JobsModule,
        EventsModule,
        AttachmentsModule,
        ExportsModule,
        KpiModule,
      ],
      providers: [
        { provide: APP_FILTER, useClass: ProblemDetailsFilter },
        { provide: APP_PIPE, useClass: ProblemValidationPipe },
        // Global guards run in this order. Authentication verifies the token (and sets the
        // tenant) without rejecting; rate limiting then counts the request per IP and, when
        // authenticated, per user; authorization finally answers 401/403/503 or lets it in.
        { provide: APP_GUARD, useClass: AuthenticationGuard },
        { provide: APP_GUARD, useClass: RequestThrottlerGuard },
        { provide: APP_GUARD, useClass: AuthorizationGuard },
      ],
    };
  }
}
