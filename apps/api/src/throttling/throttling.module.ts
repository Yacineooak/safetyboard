import { type ExecutionContext, Module } from '@nestjs/common';
import { seconds, ThrottlerModule } from '@nestjs/throttler';

import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import { RedisThrottlerStorage } from './redis-throttler.storage.js';
import {
  EXPORT_THROTTLER,
  IP_THROTTLER,
  isLimitedRoute,
  type RouteThrottler,
  throttleKey,
  UPLOAD_THROTTLER,
  USER_THROTTLER,
  userTrackerOf,
} from './request-throttler.guard.js';

@Module({
  providers: [RedisThrottlerStorage],
  exports: [RedisThrottlerStorage],
})
class ThrottlerStorageModule {}

const requestOf = (context: ExecutionContext) => context.switchToHttp().getRequest<object>();

/** A per-user limit that only counts requests to the routes marked with its decorator. */
function routeThrottler(name: RouteThrottler, ttl: number, limit: number) {
  return {
    name,
    ttl,
    limit,
    skipIf: (context: ExecutionContext) =>
      !isLimitedRoute(context, name) || userTrackerOf(requestOf(context)) === undefined,
    getTracker: (request: object) => userTrackerOf(request) ?? '',
  };
}

/**
 * Two fixed-window limits shared by every API instance through Redis, each one budget across
 * all routes:
 *
 * - `ip`: every request, authenticated or not, per client IP (`req.ip`, see TRUST_PROXY);
 * - `user`: authenticated requests, per user (`tenant_id:sub`). Behind the web BFF every
 *   browser request comes from the BFF's address, so this is the limit that tells users apart
 *   unless TRUST_PROXY makes `req.ip` the browser's address;
 * - `export`: requests to `@ExportRateLimit()` routes, per user, a much smaller budget;
 * - `upload`: requests to `@UploadRateLimit()` routes, per user, also small.
 *
 * The two route limits come on top of the IP and user limits, never instead of them.
 *
 * The guard (`RequestThrottlerGuard`) is registered in AppModule, after authentication, so the
 * user is known.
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
          routeThrottler(
            EXPORT_THROTTLER,
            seconds(config.rateLimit.windowSeconds),
            config.rateLimit.exportMaxRequests,
          ),
          routeThrottler(
            UPLOAD_THROTTLER,
            seconds(config.rateLimit.windowSeconds),
            config.rateLimit.uploadMaxRequests,
          ),
        ],
        generateKey: throttleKey,
        storage,
      }),
    }),
  ],
})
export class ThrottlingModule {}
