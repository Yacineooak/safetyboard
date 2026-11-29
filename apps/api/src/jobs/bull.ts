import { Logger } from '@nestjs/common';
import { Queue, UnrecoverableError, Worker, type Job, type Processor } from 'bullmq';
import { Redis } from 'ioredis';
import { z } from 'zod';

import { QUEUES, type DeadLetter } from './queues.js';

const logger = new Logger('Jobs');

/**
 * A Redis connection for BullMQ. Workers block on Redis, so BullMQ requires
 * `maxRetriesPerRequest: null` for them; producers in the request path fail fast instead, so a
 * request never waits on Redis indefinitely.
 */
export function createBullConnection(
  url: string,
  name: string,
  role: 'worker' | 'producer',
): Redis {
  const connection = new Redis(url, {
    connectionName: name,
    lazyConnect: true,
    ...(role === 'worker'
      ? { maxRetriesPerRequest: null }
      : { maxRetriesPerRequest: 1, connectTimeout: 2_000, commandTimeout: 2_000 }),
  });
  connection.on('error', (error: Error) => {
    logger.warn(`Redis connection error (${name}): ${error.message}`);
  });
  return connection;
}

/** A payload that fails its schema can never succeed: no retries, straight to dead letters. */
export function parseJobData<Schema extends z.ZodType>(schema: Schema, job: Job): z.infer<Schema> {
  const result = schema.safeParse(job.data);
  if (!result.success) {
    throw new UnrecoverableError(
      `Invalid ${job.queueName} job data: ${z.prettifyError(result.error)}`,
    );
  }
  return result.data;
}

/** The job has failed for the last time: every attempt is used up, or it was unrecoverable. */
export function isFinalFailure(job: Job, error: Error): boolean {
  return error instanceof UnrecoverableError || job.attemptsMade >= (job.opts.attempts ?? 1);
}

/**
 * Starts a worker for `queue` that moves jobs which failed for the last time to the
 * dead-letter queue, with their data and reason, for an operator to inspect and replay.
 * BullMQ keeps failed jobs too, but trims them; the dead-letter queue is the record.
 */
export function startWorker<Data, Result>(
  queue: string,
  processor: Processor<Data, Result>,
  options: {
    readonly connection: Redis;
    readonly deadLetters: Queue;
    readonly concurrency: number;
  },
): Worker<Data, Result> {
  const worker = new Worker<Data, Result>(queue, processor, {
    connection: options.connection,
    concurrency: options.concurrency,
    autorun: true,
  });
  worker.on('failed', (job, error) => {
    if (job === undefined) return;
    if (!isFinalFailure(job, error)) {
      logger.warn(
        { queue, job: job.id, attempt: job.attemptsMade, err: error },
        'Job failed; it will be retried',
      );
      return;
    }
    const letter: DeadLetter = {
      queue,
      name: job.name,
      jobId: job.id,
      data: job.data,
      failedReason: error.message,
      attemptsMade: job.attemptsMade,
      failedAt: new Date().toISOString(),
    };
    logger.error(
      { queue, job: job.id, attempts: job.attemptsMade, err: error },
      'Job dead-lettered',
    );
    void options.deadLetters
      .add('dead-letter', letter, { removeOnComplete: false })
      .catch((deadLetterError: unknown) => {
        logger.error({ err: deadLetterError }, 'Could not record a dead letter');
      });
  });
  worker.on('error', (error) => {
    logger.warn({ queue, err: error }, 'Worker error');
  });
  return worker;
}

/** The dead-letter queue: written to, never processed by the application. */
export function deadLetterQueue(connection: Redis): Queue<DeadLetter> {
  return new Queue<DeadLetter>(QUEUES.deadLetter, { connection });
}
