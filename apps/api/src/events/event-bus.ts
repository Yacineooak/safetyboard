import { Inject, Injectable } from '@nestjs/common';
import type { Redis } from 'ioredis';

import { REDIS_CLIENT } from '../redis/redis.module.js';

export const EVENT_TYPES = ['incident.created', 'incident.updated', 'action.updated'] as const;
export type EventType = (typeof EVENT_TYPES)[number];

/** One live event as clients receive it. `id` is its Redis stream id, which only grows. */
export interface LiveEvent {
  readonly id: string;
  readonly type: EventType;
  readonly data: string;
}

/** Per tenant: a capped stream for replay (Last-Event-ID) and a channel for live delivery. */
export function eventStreamKey(tenantId: string): string {
  return `safetyboard:events:{${tenantId}}`;
}
export const EVENT_CHANNEL_PREFIX = 'safetyboard:events:';
export function eventChannel(tenantId: string): string {
  return `${EVENT_CHANNEL_PREFIX}${tenantId}`;
}

/** Events kept per tenant for reconnecting clients; older ones are trimmed. */
export const RETAINED_EVENTS = 1_000;

/**
 * Appends to the tenant's stream and publishes the entry with its id, atomically, so a client
 * that reconnects with Last-Event-ID can tell exactly which events it missed.
 *
 * KEYS[1] stream; ARGV[1] channel, ARGV[2] type, ARGV[3] data (JSON), ARGV[4] retention
 */
export const PUBLISH_EVENT_SCRIPT = `
local id = redis.call('XADD', KEYS[1], 'MAXLEN', '~', ARGV[4], '*', 'type', ARGV[2], 'data', ARGV[3])
redis.call('PUBLISH', ARGV[1], cjson.encode({ id = id, type = ARGV[2], data = ARGV[3] }))
return id
`;

/** Publishes tenant-scoped live events. Call it after commit (see `DomainEvents`). */
@Injectable()
export class EventBus {
  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {}

  async publish(tenantId: string, type: EventType, data: Record<string, unknown>): Promise<string> {
    // Redis caches the compiled script by its hash; the text is a few hundred bytes.
    const id = await this.redis.eval(
      PUBLISH_EVENT_SCRIPT,
      1,
      eventStreamKey(tenantId),
      eventChannel(tenantId),
      type,
      JSON.stringify(data),
      RETAINED_EVENTS,
    );
    return String(id);
  }
}
