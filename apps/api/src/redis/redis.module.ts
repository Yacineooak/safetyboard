import { Global, Inject, Logger, Module, type OnApplicationShutdown } from '@nestjs/common';
import { Redis } from 'ioredis';

import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';

/** Injection token for the shared ioredis client. */
export const REDIS_CLIENT = Symbol('REDIS_CLIENT');

const logger = new Logger('Redis');

export function createRedisClient(url: string): Redis {
  const client = new Redis(url, {
    connectionName: 'safetyboard-api',
    // Connect on first use: building the app (tests, OpenAPI export) needs no Redis.
    lazyConnect: true,
    connectTimeout: 2_000,
    commandTimeout: 2_000,
    // Fail a command quickly while Redis is down instead of queueing it indefinitely.
    maxRetriesPerRequest: 1,
  });
  // Without a listener ioredis prints "Unhandled error event" to the console on every failed
  // reconnect; route those through the structured logger instead.
  client.on('error', (error: Error) => {
    logger.warn(`Redis connection error: ${error.message}`);
  });
  return client;
}

@Global()
@Module({
  providers: [
    {
      provide: REDIS_CLIENT,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) => createRedisClient(config.redis.url),
    },
  ],
  exports: [REDIS_CLIENT],
})
export class RedisModule implements OnApplicationShutdown {
  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {}

  async onApplicationShutdown(): Promise<void> {
    if (this.redis.status === 'ready') {
      await this.redis.quit();
    } else {
      // Never connected, or still trying: close without a round trip.
      this.redis.disconnect();
    }
  }
}
