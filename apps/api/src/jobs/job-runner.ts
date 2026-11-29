import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import type { Queue, Worker } from 'bullmq';
import type { Redis } from 'ioredis';

import { APP_CONFIG } from '../config/config.module.js';
import type { WorkerConfig } from '../config/env.js';
import { createBullConnection, deadLetterQueue, startWorker } from './bull.js';
import { JobProcessors } from './job-processors.js';
import { JobQueues } from './job-queues.js';
import { DEFAULT_JOB_OPTIONS, jobId, QUEUES, utcDay, type DeadLetter } from './queues.js';

/**
 * The worker process: one BullMQ worker per queue, the nightly schedules, and an orderly
 * shutdown that lets running jobs finish before the process exits (SIGTERM from Docker).
 */
@Injectable()
export class JobRunner implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(JobRunner.name);
  private readonly workers: Worker[] = [];
  private connection: Redis | undefined;
  private deadLetters: Queue<DeadLetter> | undefined;

  constructor(
    @Inject(APP_CONFIG) private readonly config: WorkerConfig,
    private readonly processors: JobProcessors,
    private readonly queues: JobQueues,
  ) {}

  /** Whether every worker is running, for the health endpoint. */
  get running(): boolean {
    return this.workers.length > 0 && this.workers.every((worker) => worker.isRunning());
  }

  async onApplicationBootstrap(): Promise<void> {
    this.connection = createBullConnection(this.config.redis.url, 'safetyboard-worker', 'worker');
    this.deadLetters = deadLetterQueue(this.connection);
    const options = {
      connection: this.connection,
      deadLetters: this.deadLetters,
      concurrency: this.config.worker.concurrency,
    };
    this.workers.push(
      startWorker(QUEUES.kpi, (job) => this.processors.kpi(job), options),
      startWorker(QUEUES.reminders, (job) => this.processors.reminders(job), options),
      startWorker(QUEUES.exports, (job) => this.processors.exports(job), options),
      startWorker(QUEUES.maintenance, (job) => this.processors.maintenance(job), options),
    );

    const { timezone } = this.config.schedules;
    for (const [queue, pattern] of [
      [QUEUES.kpi, this.config.schedules.kpi],
      [QUEUES.reminders, this.config.schedules.reminders],
      [QUEUES.maintenance, this.config.schedules.maintenance],
    ] as const) {
      // Idempotent: the scheduler id is fixed, so restarts update it instead of adding more.
      await this.queues
        .get(queue)
        .upsertJobScheduler(
          `${queue}-nightly`,
          { pattern, tz: timezone },
          { name: 'fan-out', data: { kind: 'fan-out' }, opts: DEFAULT_JOB_OPTIONS },
        );
    }
    // Today's figures right away, so a fresh stack has a dashboard before the first night.
    await this.queues
      .get(QUEUES.kpi)
      .add(
        'fan-out',
        { kind: 'fan-out' },
        { ...DEFAULT_JOB_OPTIONS, jobId: jobId('kpi', 'startup', utcDay()) },
      );
    this.logger.log({ timezone, schedules: this.config.schedules }, 'Worker started');
  }

  async onApplicationShutdown(signal?: string): Promise<void> {
    this.logger.log({ signal }, 'Worker stopping: waiting for running jobs to finish');
    // close() stops taking new jobs and resolves once the active ones are done.
    await Promise.all(this.workers.map((worker) => worker.close()));
    await this.deadLetters?.close();
    this.connection?.disconnect();
    this.logger.log('Worker stopped');
  }
}
