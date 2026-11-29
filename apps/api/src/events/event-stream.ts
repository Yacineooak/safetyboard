import { Inject, Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import { Redis } from 'ioredis';
import { filter, Observable, Subject } from 'rxjs';

import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import { REDIS_CLIENT } from '../redis/redis.module.js';
import {
  EVENT_CHANNEL_PREFIX,
  EVENT_TYPES,
  eventStreamKey,
  type EventType,
  type LiveEvent,
} from './event-bus.js';
import { compareStreamIds, READY_MARKER, RESYNC_EVENT, type StreamItem } from './sse.js';

const isEventType = (value: string): value is EventType =>
  (EVENT_TYPES as readonly string[]).includes(value);

/**
 * Live events for SSE clients. Each API instance keeps one Redis subscription for every
 * tenant and fans messages out in memory, filtered by tenant; a client only ever receives its
 * own tenant's events. Reconnecting clients send Last-Event-ID and get what they missed from
 * the tenant's capped stream, then live events, with no gap and no duplicate: live events are
 * buffered while the replay runs.
 */
@Injectable()
export class EventStream implements OnApplicationShutdown {
  private readonly logger = new Logger(EventStream.name);
  private readonly live = new Subject<{ readonly tenantId: string; readonly event: LiveEvent }>();
  private subscriber: Redis | undefined;
  private subscribed: Promise<void> | undefined;

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
  ) {}

  events(tenantId: string, lastEventId: string | undefined): Observable<StreamItem> {
    return new Observable<StreamItem>((subscriber) => {
      let replaying = true;
      let lastSent = lastEventId;
      const buffered: LiveEvent[] = [];
      const send = (event: LiveEvent) => {
        if (lastSent !== undefined && compareStreamIds(event.id, lastSent) <= 0) return;
        lastSent = event.id;
        subscriber.next(event);
      };
      const subscription = this.live
        .pipe(filter((message) => message.tenantId === tenantId))
        .subscribe(({ event }) => {
          if (replaying) buffered.push(event);
          else send(event);
        });

      this.subscribe()
        .then(async () => {
          if (lastEventId !== undefined) {
            const missed = await this.replay(tenantId, lastEventId);
            if (missed.trimmed) subscriber.next({ type: RESYNC_EVENT, data: '{}' });
            missed.events.forEach(send);
          }
          replaying = false;
          buffered.splice(0).forEach(send);
          subscriber.next({ type: READY_MARKER, data: '' });
        })
        .catch((error: unknown) => {
          subscriber.error(error);
        });

      return () => {
        subscription.unsubscribe();
      };
    });
  }

  async onApplicationShutdown(): Promise<void> {
    this.live.complete();
    if (this.subscriber !== undefined) await this.subscriber.quit().catch(() => undefined);
  }

  /**
   * One pattern subscription per process, opened by the first client. If opening it fails, the
   * next client tries again; once open, ioredis reconnects and resubscribes on its own.
   */
  private subscribe(): Promise<void> {
    this.subscribed ??= this.openSubscription().catch((error: unknown) => {
      this.subscribed = undefined;
      throw error;
    });
    return this.subscribed;
  }

  private async openSubscription(): Promise<void> {
    const subscriber = new Redis(this.config.redis.url, {
      connectionName: 'safetyboard-events',
      lazyConnect: true,
    });
    subscriber.on('error', (error: Error) => {
      this.logger.warn(`Event subscription error: ${error.message}`);
    });
    subscriber.on('pmessage', (_pattern: string, channel: string, message: string) => {
      const event = this.parse(message);
      if (event === undefined) return;
      this.live.next({ tenantId: channel.slice(EVENT_CHANNEL_PREFIX.length), event });
    });
    try {
      await subscriber.connect();
      await subscriber.psubscribe(`${EVENT_CHANNEL_PREFIX}*`);
    } catch (error) {
      // Stops ioredis from reconnecting in the background: the next client opens a new one.
      subscriber.disconnect();
      throw error;
    }
    this.subscriber = subscriber;
  }

  private parse(message: string): LiveEvent | undefined {
    try {
      const parsed = JSON.parse(message) as { id?: unknown; type?: unknown; data?: unknown };
      if (
        typeof parsed.id === 'string' &&
        typeof parsed.type === 'string' &&
        isEventType(parsed.type) &&
        typeof parsed.data === 'string'
      ) {
        return { id: parsed.id, type: parsed.type, data: parsed.data };
      }
    } catch {
      // Fall through: a message this process cannot read is dropped, not forwarded.
    }
    this.logger.warn('Dropped an unreadable live event');
    return undefined;
  }

  /** Events after `lastEventId`, and whether some of them were already trimmed. */
  private async replay(
    tenantId: string,
    lastEventId: string,
  ): Promise<{ events: LiveEvent[]; trimmed: boolean }> {
    const key = eventStreamKey(tenantId);
    const [oldest] = await this.redis.xrange(key, '-', '+', 'COUNT', 1);
    const trimmed = oldest !== undefined && compareStreamIds(oldest[0], lastEventId) > 0;
    const entries = await this.redis.xrange(key, `(${lastEventId}`, '+', 'COUNT', 1_000);
    const events = entries.flatMap(([id, fields]): LiveEvent[] => {
      // Entries are flat [name, value, ...] lists; names sit at even positions.
      const field = (name: string): string | undefined => {
        const index = fields.indexOf(name);
        return index % 2 === 0 ? fields[index + 1] : undefined;
      };
      const type = field('type');
      const data = field('data');
      // Anything this process did not write is skipped, like an unreadable live message.
      return type !== undefined && isEventType(type) && data !== undefined
        ? [{ id, type, data }]
        : [];
    });
    return { events, trimmed };
  }
}
