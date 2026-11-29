import { createServer, type AddressInfo } from 'node:net';

import { Logger } from '@nestjs/common';
import { RedisContainer, type StartedRedisContainer } from '@testcontainers/redis';
import { Queue, QueueEvents, type Job, type Worker } from 'bullmq';
import type { Redis } from 'ioredis';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';

import {
  createBullConnection,
  deadLetterQueue,
  parseJobData,
  startWorker,
} from '../../src/jobs/bull.js';
import type { DeadLetter } from '../../src/jobs/queues.js';
import { REDIS_IMAGE } from '../support/images.js';

/*
 * The behaviour every queue shares, on a real Redis: retries with backoff, dead-lettering of
 * jobs that exhaust their attempts or can never succeed, and a shutdown that lets running jobs
 * finish. Uses test queues with fast backoff; the real queues use the same startWorker.
 */

let redis: StartedRedisContainer;
let connection: Redis;
let deadLetters: Queue<DeadLetter>;
const cleanup: (() => Promise<unknown>)[] = [];
let queueIndex = 0;

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A port nothing listens on right now. */
async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function testQueue<Data>(
  processor: (job: Job<Data>) => Promise<unknown>,
  letters: Queue<DeadLetter> = deadLetters,
) {
  queueIndex += 1;
  const name = `test-queue-${String(queueIndex)}`;
  const queue = new Queue<Data>(name, { connection });
  const events = new QueueEvents(name, { connection: connection.duplicate() });
  await events.waitUntilReady();
  const worker: Worker<Data> = startWorker(name, processor, {
    connection,
    deadLetters: letters,
    concurrency: 1,
  });
  cleanup.push(
    () => worker.close(),
    () => events.close(),
    () => queue.close(),
  );
  return { name, queue, events, worker };
}

async function lettersFor(queue: string): Promise<DeadLetter[]> {
  await delay(200);
  const jobs = await deadLetters.getJobs(['waiting', 'active', 'completed', 'failed', 'delayed']);
  return jobs.map((job) => job.data).filter((letter) => letter.queue === queue);
}

beforeAll(async () => {
  // The failures below are expected; keep their warnings out of the test output.
  Logger.overrideLogger(false);
  redis = await new RedisContainer(REDIS_IMAGE).start();
  connection = createBullConnection(redis.getConnectionUrl(), 'retries-test', 'worker');
  deadLetters = deadLetterQueue(connection);
});

afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

afterAll(async () => {
  await deadLetters.close();
  connection.disconnect();
  await redis.stop();
});

describe('retries', () => {
  it('retries a failing job with backoff until it succeeds, without dead-lettering it', async () => {
    const attempts: number[] = [];
    const { name, queue, events } = await testQueue((job) => {
      attempts.push(Date.now());
      if (job.attemptsMade < 2) {
        return Promise.reject(new Error(`transient failure ${String(job.attemptsMade)}`));
      }
      return Promise.resolve('done');
    });

    const job = await queue.add(
      'flaky',
      {},
      {
        attempts: 4,
        backoff: { type: 'exponential', delay: 200 },
      },
    );
    await expect(job.waitUntilFinished(events, 10_000)).resolves.toBe('done');

    expect(attempts).toHaveLength(3);
    const [first = 0, second = 0, third = 0] = attempts;
    // Exponential: about 200 ms, then about 400 ms.
    expect(second - first).toBeGreaterThanOrEqual(180);
    expect(third - second).toBeGreaterThanOrEqual(380);
    expect(await lettersFor(name)).toEqual([]);
  });

  it('dead-letters a job once it has used every attempt, with its data and reason', async () => {
    const { name, queue, events } = await testQueue(() =>
      Promise.reject(new Error('the dependency is down')),
    );

    const job = await queue.add(
      'doomed',
      { tenantId: 'x', exportId: 'y' },
      {
        jobId: 'doomed-1',
        attempts: 3,
        backoff: { type: 'fixed', delay: 100 },
      },
    );
    await expect(job.waitUntilFinished(events, 10_000)).rejects.toThrow('the dependency is down');

    expect(await lettersFor(name)).toEqual([
      {
        queue: name,
        name: 'doomed',
        jobId: 'doomed-1',
        data: { tenantId: 'x', exportId: 'y' },
        failedReason: 'the dependency is down',
        attemptsMade: 3,
        failedAt: expect.any(String) as string,
      },
    ]);
  });

  it('never retries a job whose payload can not be valid, and dead-letters it at once', async () => {
    let calls = 0;
    const { name, queue, events } = await testQueue((job) => {
      calls += 1;
      return Promise.resolve(job).then((data) =>
        parseJobData(z.strictObject({ tenantId: z.uuid() }), data),
      );
    });

    const job = await queue.add('malformed', { tenantId: 'not-a-uuid' }, { attempts: 5 });
    await expect(job.waitUntilFinished(events, 10_000)).rejects.toThrow(/Invalid test-queue/);

    expect(calls).toBe(1);
    const [letter] = await lettersFor(name);
    expect(letter).toMatchObject({ attemptsMade: 1 });
    expect(letter?.failedReason).toContain('tenantId');
  });
});

describe('shutdown', () => {
  it('lets the running job finish before the worker stops', async () => {
    let finished = false;
    const { queue, worker } = await testQueue(async () => {
      await delay(600);
      finished = true;
      return 'finished';
    });

    const job = await queue.add('long', {});
    // Wait until the job is running, then stop the worker as SIGTERM would.
    for (let attempt = 0; attempt < 100 && (await job.getState()) !== 'active'; attempt += 1) {
      await delay(20);
    }
    await worker.close();

    expect(finished).toBe(true);
    expect(await queue.getJobState(job.id ?? '')).toBe('completed');
  });
});

describe('failures around the queues', () => {
  it('keeps processing when a dead letter cannot be recorded', async () => {
    const refusing = {
      add: () => Promise.reject(new Error('dead-letter queue unavailable')),
    } as unknown as Queue<DeadLetter>;
    const { queue, events } = await testQueue(
      (job) => (job.name === 'bad' ? Promise.reject(new Error('boom')) : Promise.resolve('ok')),
      refusing,
    );

    const bad = await queue.add('bad', {}, { attempts: 1 });
    await expect(bad.waitUntilFinished(events, 10_000)).rejects.toThrow('boom');
    const good = await queue.add('good', {});
    await expect(good.waitUntilFinished(events, 10_000)).resolves.toBe('ok');
  });

  it('fails fast in the request path when Redis is unreachable', async () => {
    const producer = createBullConnection(
      `redis://127.0.0.1:${String(await freePort())}`,
      'unreachable-test',
      'producer',
    );
    const started = Date.now();
    await expect(producer.ping()).rejects.toThrow();
    expect(Date.now() - started).toBeLessThan(15_000);
    producer.disconnect();
  });
});
