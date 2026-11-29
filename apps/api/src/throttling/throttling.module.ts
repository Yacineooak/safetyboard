import { type ExecutionContext, Module } from '@nestjs/common';
import { seconds, ThrottlerModule } from '@nestjs/throttler';

import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import { RedisThrottlerStorage } from './redis-throttler.storage.js';
import {
  IP_THROTTLER,
  throttleKey,
  USER_THROTTLER,
  userTrackerOf,
} from './request-throttler.guard.js';

@Module({
  providers: [RedisThrottlerStorage],
  exports: [RedisThrottlerStorage],
})
class ThrottlerStorageModule {}

const requestOf = (context: ExecutionContext) => context.switchToHttp().getRequest<object>();

/**
 * Two fixed-window limits shared by every API instance through Redis, each one budget across
 * all routes:
 *
 * - `ip`: every request, authenticated or not, per client IP (`req.ip`, see TRUST_PROXY);
 * - `user`: authenticated requests, per user (`tenant_id:sub`). Behind the web BFF every
 *   browser request comes from the BFF's address, so this is the limit that tells users apart
 *   unless TRUST_PROXY makes `req.ip` the browser's address.
 *
 * The guard (`RequestThrottlerGuard`) is registered in AppModule, after authentication, so the
 * user is known. Stricter limits for auth-adjacent and export routes come with those routes.
 */
@Module({
  imports: [
    ThrottlerModule.forRootAsync({
      imports: [ThrottlerStorageModule],
      inject: [APP_CONFIG, RedisThrottlerStorage],
      useFactory: (config: AppConfig, storage: RedisThrottlerStorage) => ({
        throttlers: [
          {
            name: IP_THROTTLER,
            ttl: seconds(config.rateLimit.windowSeconds),
            limit: config.rateLimit.ipMaxRequests,
          },
          {
            name: USER_THROTTLER,
            ttl: seconds(config.rateLimit.windowSeconds),
            limit: config.rateLimit.userMaxRequests,
            skipIf: (context) => userTrackerOf(requestOf(context)) === undefined,
            getTracker: (request) => userTrackerOf(request) ?? '',
          },
        ],
        generateKey: throttleKey,
        storage,
      }),
    }),
  ],
})
export class ThrottlingModule {}
