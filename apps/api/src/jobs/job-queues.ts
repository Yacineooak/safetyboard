import { Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';

import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import { createBullConnection } from './bull.js';
import type { QueueName } from './queues.js';

/**
 * Producer side of the queues, shared by the API (exports) and the worker (fan-out, dead
 * letters). Queues and their connection are created on first use, so building the API (tests,
 * OpenAPI export) needs no Redis.
 */
@Injectable()
export class JobQueues implements OnApplicationShutdown {
  private connection: Redis | undefined;
  private readonly queues = new Map<QueueName, Queue>();

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  get(name: QueueName): Queue {
    let queue = this.queues.get(name);
    if (queue === undefined) {
      this.connection ??= createBullConnection(
        this.config.redis.url,
        'safetyboard-queues',
        'producer',
      );
      queue = new Queue(name, { connection: this.connection });
      this.queues.set(name, queue);
    }
    return queue;
  }

  async onApplicationShutdown(): Promise<void> {
    await Promise.all([...this.queues.values()].map((queue) => queue.close()));
    this.connection?.disconnect();
  }
}
