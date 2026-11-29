import { createServer, type AddressInfo } from 'node:net';

import type { Redis } from 'ioredis';
import { afterEach, describe, expect, it } from 'vitest';

import type { WorkerConfig } from '../config/env.js';
import type { JobRunner } from './job-runner.js';
import { WorkerHealth } from './worker-health.js';

/** A port nothing listens on right now. */
async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

const started: WorkerHealth[] = [];

async function start(state: { running: boolean; redisUp: boolean }) {
  const port = await freePort();
  const config = { worker: { healthPort: port } } as WorkerConfig;
  const redis = {
    ping: () => (state.redisUp ? Promise.resolve('PONG') : Promise.reject(new Error('down'))),
  } as unknown as Redis;
  const runner = {
    get running() {
      return state.running;
    },
  } as JobRunner;
  const health = new WorkerHealth(config, redis, runner);
  await health.onApplicationBootstrap();
  started.push(health);
  return (path: string) => fetch(`http://127.0.0.1:${String(port)}${path}`);
}

afterEach(async () => {
  await Promise.all(started.splice(0).map((health) => health.onApplicationShutdown()));
});

describe('WorkerHealth', () => {
  it('answers 200 while every worker runs and Redis answers', async () => {
    const get = await start({ running: true, redisUp: true });
    const response = await get('/health');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'ok' });
  });

  it('answers 503 when a worker stopped or Redis does not answer', async () => {
    const state = { running: false, redisUp: true };
    const get = await start(state);
    expect((await get('/health')).status).toBe(503);

    state.running = true;
    state.redisUp = false;
    const response = await get('/health');
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ status: 'unavailable' });
  });

  it('serves nothing but /health', async () => {
    const get = await start({ running: true, redisUp: true });
    expect((await get('/')).status).toBe(404);
    expect((await get('/health/extra')).status).toBe(404);
  });

  it('shuts down cleanly, even when it never started', async () => {
    const idle = new WorkerHealth(
      { worker: { healthPort: 0 } } as WorkerConfig,
      {} as Redis,
      {} as JobRunner,
    );
    await expect(idle.onApplicationShutdown()).resolves.toBeUndefined();
  });
});
