import { Inject, Injectable } from '@nestjs/common';
import type { ThrottlerStorage } from '@nestjs/throttler';
import type { Redis, Result } from 'ioredis';

import { ProblemException } from '../common/problem/problem.exception.js';
import { REDIS_CLIENT } from '../redis/redis.module.js';

/**
 * Fixed-window counter with an optional block, in one atomic script so concurrent requests
 * across API instances cannot race. Returns { hits, window ttl ms, blocked (0/1), block ttl ms }.
 *
 * KEYS[1] hit counter for the current window, KEYS[2] block marker
 * ARGV[1] window length (ms), ARGV[2] limit, ARGV[3] block duration (ms, 0 = none)
 */
export const THROTTLE_SCRIPT = `
local windowMs = tonumber(ARGV[1])
local limit = tonumber(ARGV[2])
local blockMs = tonumber(ARGV[3])

local blockTtl = redis.call('PTTL', KEYS[2])
if blockTtl > 0 then
  local hits = tonumber(redis.call('GET', KEYS[1]) or '0')
  local hitsTtl = math.max(redis.call('PTTL', KEYS[1]), 0)
  return { hits, hitsTtl, 1, blockTtl }
end

local hits = redis.call('INCR', KEYS[1])
local hitsTtl = redis.call('PTTL', KEYS[1])
if hitsTtl < 0 then
  redis.call('PEXPIRE', KEYS[1], windowMs)
  hitsTtl = windowMs
end

if hits > limit then
  if blockMs > 0 then
    redis.call('SET', KEYS[2], '1', 'PX', blockMs)
    return { hits, hitsTtl, 1, blockMs }
  end
  return { hits, hitsTtl, 1, hitsTtl }
end
return { hits, hitsTtl, 0, 0 }
`;

declare module 'ioredis' {
  interface RedisCommander<Context> {
    safetyboardThrottle(
      hitsKey: string,
      blockKey: string,
      windowMs: number,
      limit: number,
      blockMs: number,
    ): Result<[number, number, number, number], Context>;
  }
}

const toSeconds = (ms: number): number => Math.max(0, Math.ceil(ms / 1000));

/** `@nestjs/throttler` storage shared by every API instance through Redis. */
@Injectable()
export class RedisThrottlerStorage implements ThrottlerStorage {
  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {
    redis.defineCommand('safetyboardThrottle', { numberOfKeys: 2, lua: THROTTLE_SCRIPT });
  }

  async increment(
    key: string,
    ttl: number,
    limit: number,
    blockDuration: number,
    throttlerName: string,
  ): Promise<{
    totalHits: number;
    timeToExpire: number;
    isBlocked: boolean;
    timeToBlockExpire: number;
  }> {
    // The hash tag ({...}) keeps both keys in one Redis Cluster slot, as the script requires.
    const base = `safetyboard:throttle:{${throttlerName}:${key}}`;
    let result: [number, number, number, number];
    try {
      result = await this.redis.safetyboardThrottle(
        `${base}:hits`,
        `${base}:block`,
        ttl,
        limit,
        blockDuration,
      );
    } catch (error) {
      // Fail closed: without the shared counter the API cannot enforce its limits.
      throw new ProblemException(
        'service-unavailable',
        'Rate limiting is temporarily unavailable.',
        {},
        { cause: error },
      );
    }
    const [totalHits, windowTtlMs, blocked, blockTtlMs] = result;
    return {
      totalHits,
      timeToExpire: toSeconds(windowTtlMs),
      isBlocked: blocked === 1,
      timeToBlockExpire: toSeconds(blockTtlMs),
    };
  }
}
