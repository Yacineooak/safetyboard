import { Inject, Injectable } from '@nestjs/common';
import { HealthIndicatorService } from '@nestjs/terminus';
import type { Redis } from 'ioredis';

import { REDIS_CLIENT } from '../redis/redis.module.js';

@Injectable()
export class RedisHealthIndicator {
  constructor(
    private readonly indicator: HealthIndicatorService,
    @Inject(REDIS_CLIENT) private readonly redis: Pick<Redis, 'ping'>,
  ) {}

  /** Up when Redis answers PING. Failure messages stay generic: no hosts or error text. */
  async check<const Key extends string>(key: Key) {
    const session = this.indicator.check(key);
    try {
      await this.redis.ping();
      return session.up();
    } catch {
      return session.down({ message: 'unreachable' });
    }
  }
}
