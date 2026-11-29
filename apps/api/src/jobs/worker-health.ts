import { createServer, type Server } from 'node:http';

import {
  Inject,
  Injectable,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import type { Redis } from 'ioredis';

import { APP_CONFIG } from '../config/config.module.js';
import type { WorkerConfig } from '../config/env.js';
import { REDIS_CLIENT } from '../redis/redis.module.js';
import { JobRunner } from './job-runner.js';

/**
 * `GET /health` on 127.0.0.1 inside the worker container, for its Docker healthcheck: 200 when
 * every queue worker runs and Redis answers, 503 otherwise. Bound to loopback, never published.
 */
@Injectable()
export class WorkerHealth implements OnApplicationBootstrap, OnApplicationShutdown {
  private server: Server | undefined;

  constructor(
    @Inject(APP_CONFIG) private readonly config: WorkerConfig,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    private readonly runner: JobRunner,
  ) {}

  async healthy(): Promise<boolean> {
    if (!this.runner.running) return false;
    try {
      await this.redis.ping();
      return true;
    } catch {
      return false;
    }
  }

  onApplicationBootstrap(): Promise<void> {
    this.server = createServer((request, response) => {
      if (request.url !== '/health') {
        response.writeHead(404).end();
        return;
      }
      void this.healthy().then((ok) => {
        response
          .writeHead(ok ? 200 : 503, { 'content-type': 'application/json' })
          .end(JSON.stringify({ status: ok ? 'ok' : 'unavailable' }));
      });
    });
    return new Promise((resolve) => {
      this.server?.listen(this.config.worker.healthPort, '127.0.0.1', resolve);
    });
  }

  onApplicationShutdown(): Promise<void> {
    return new Promise((resolve) => {
      if (this.server === undefined) resolve();
      else
        this.server.close(() => {
          resolve();
        });
    });
  }
}
