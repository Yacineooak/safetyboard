import { connect as connectTcp, createServer, type AddressInfo, type Socket } from 'node:net';

import { Redis } from 'ioredis';
import { firstValueFrom, takeWhile, toArray } from 'rxjs';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { AppConfig } from '../../src/config/env.js';
import { EventBus, eventChannel, eventStreamKey } from '../../src/events/event-bus.js';
import { EventStream } from '../../src/events/event-stream.js';
import { READY_MARKER, type StreamItem } from '../../src/events/sse.js';
import type { IncidentDto } from '../../src/incidents/incidents.schemas.js';
import { ALDER, BIRCH, startDomainApp, type DomainFixture } from '../support/domain-app.js';
import { createTestApp } from '../support/test-app.js';
import { bearer } from '../support/tokens.js';

/*
 * Server-sent events end to end: PostgreSQL and Redis, the real API listening on a port, and
 * clients reading the stream with fetch. Proves that events are tenant-scoped, published only
 * after commit, replayed after Last-Event-ID, and that the stream ends with the token.
 */

interface SseMessage {
  readonly id: string | undefined;
  readonly event: string;
  readonly data: string;
}

interface Client {
  readonly messages: SseMessage[];
  readonly status: number;
  readonly contentType: string | null;
  /** Resolves once the server says the subscription is live (`: ready`). */
  readonly ready: Promise<void>;
  /** Resolves when the server ends the stream. */
  readonly ended: Promise<void>;
  waitFor(predicate: (messages: SseMessage[]) => boolean, timeoutMs?: number): Promise<void>;
  close(): void;
}

let f: DomainFixture;
let base: string;
let site: string;

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A port nothing listens on right now. */
async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return port;
}
const LF = String.fromCharCode(10);

function parse(block: string): SseMessage | 'ready' | undefined {
  const lines = block.split(LF);
  if (lines.includes(': ready')) return 'ready';
  const field = (name: string) =>
    lines.find((line) => line.startsWith(`${name}: `))?.slice(name.length + 2);
  const event = field('event');
  return event === undefined ? undefined : { id: field('id'), event, data: field('data') ?? '' };
}

async function connect(authorization: string, lastEventId?: string): Promise<Client> {
  const controller = new AbortController();
  const response = await fetch(`${base}/api/v1/events`, {
    headers: {
      authorization,
      ...(lastEventId === undefined ? {} : { 'last-event-id': lastEventId }),
    },
    signal: controller.signal,
  });
  const messages: SseMessage[] = [];
  let markReady: () => void = () => undefined;
  const ready = new Promise<void>((resolve) => {
    markReady = resolve;
  });
  const ended = (async () => {
    if (response.body === null) return;
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) return;
        buffer += value;
        let end = buffer.indexOf(LF + LF);
        while (end !== -1) {
          const parsed = parse(buffer.slice(0, end));
          buffer = buffer.slice(end + 2);
          if (parsed === 'ready') markReady();
          else if (parsed !== undefined) messages.push(parsed);
          end = buffer.indexOf(LF + LF);
        }
      }
    } catch {
      // Aborted by close().
    }
  })();
  return {
    messages,
    status: response.status,
    contentType: response.headers.get('content-type'),
    ready,
    ended,
    waitFor: async (predicate, timeoutMs = 5_000) => {
      const deadline = Date.now() + timeoutMs;
      while (!predicate(messages)) {
        if (Date.now() > deadline) throw new Error(`timed out; got ${JSON.stringify(messages)}`);
        await delay(25);
      }
    },
    close: () => {
      controller.abort();
    },
  };
}

async function report(as: string, siteId = site): Promise<IncidentDto> {
  const response = await f
    .http()
    .post('/api/v1/incidents')
    .set('Authorization', await f.auth(as))
    .send({
      site_id: siteId,
      title: 'Pallet fell from the second rack level',
      description: 'No one hurt; area cordoned off.',
      severity: 'high',
      occurred_at: new Date(Date.now() - 60_000).toISOString(),
    })
    .expect(201);
  return response.body as IncidentDto;
}

beforeAll(async () => {
  f = await startDomainApp({ redis: true });
  await f.app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${String((f.app.getHttpServer().address() as AddressInfo).port)}`;
  const [row] = await f.sql<{ id: string }>(
    'SELECT id FROM sites WHERE tenant_id = $1 ORDER BY name LIMIT 1',
    [ALDER],
  );
  site = row?.id ?? '';
}, 240_000);

afterAll(async () => {
  await f.close();
});

describe('GET /api/v1/events', () => {
  it('streams text/event-stream to any reader, and refuses callers without a token', async () => {
    const viewer = await connect(await f.auth('viewer@alder.example'));
    await viewer.ready;
    expect(viewer.status).toBe(200);
    expect(viewer.contentType).toMatch(/^text\/event-stream/);
    viewer.close();

    const anonymous = await fetch(`${base}/api/v1/events`);
    expect(anonymous.status).toBe(401);
  });

  it("delivers a tenant's events to that tenant only, after commit", async () => {
    const alder = await connect(await f.auth('viewer@alder.example'));
    const birch = await connect(await f.auth('viewer@birch.example'));
    await Promise.all([alder.ready, birch.ready]);

    const incident = await report('reporter@alder.example');
    await alder.waitFor((m) => m.some((e) => e.event === 'incident.created'));

    const created = alder.messages.find((e) => e.event === 'incident.created');
    expect(created?.id).toMatch(/^\d+-\d+$/);
    expect(JSON.parse(created?.data ?? '{}')).toEqual({
      incident_id: incident.id,
      reference: incident.reference,
      status: 'reported',
      severity: 'high',
      version: 1,
    });

    await delay(500);
    expect(birch.messages).toEqual([]);
    alder.close();
    birch.close();
  });

  it('announces transitions and action changes, and nothing for a failed request', async () => {
    const stream = await connect(await f.auth('manager@alder.example'));
    await stream.ready;
    const auth = await f.auth('manager@alder.example');
    const incident = await report('manager@alder.example');

    // An illegal move rolls back: no event.
    await f
      .http()
      .post(`/api/v1/incidents/${incident.id}/transitions`)
      .set('Authorization', auth)
      .send({ to: 'closed', version: 1 })
      .expect(409);
    await f
      .http()
      .post(`/api/v1/incidents/${incident.id}/transitions`)
      .set('Authorization', auth)
      .send({ to: 'investigating', version: 1 })
      .expect(200);
    const action = await f
      .http()
      .post(`/api/v1/incidents/${incident.id}/actions`)
      .set('Authorization', auth)
      .send({ title: 'Re-strap the rack', due_date: '2026-12-15' })
      .expect(201);

    await stream.waitFor((m) => m.some((e) => e.event === 'action.updated'));
    const mine = stream.messages.filter((e) => e.data.includes(incident.id));
    expect(mine.map((e) => e.event)).toEqual([
      'incident.created',
      'incident.updated',
      'action.updated',
    ]);
    expect(JSON.parse(mine[1]?.data ?? '{}')).toMatchObject({
      status: 'investigating',
      version: 2,
    });
    expect(JSON.parse(mine[2]?.data ?? '{}')).toEqual({
      action_id: (action.body as { id: string }).id,
      incident_id: incident.id,
      status: 'open',
      version: 1,
    });
    stream.close();
  });

  it('replays what a client missed after its Last-Event-ID, in order and without repeats', async () => {
    const auth = await f.auth('viewer@alder.example');
    const first = await connect(auth);
    await first.ready;
    await report('reporter@alder.example');
    await first.waitFor((m) => m.length === 1);
    const lastSeen = first.messages[0]?.id ?? '';
    first.close();

    const missed = [await report('reporter@alder.example'), await report('reporter@alder.example')];
    const second = await connect(auth, lastSeen);
    await second.ready;
    await report('reporter@alder.example');
    await second.waitFor((m) => m.length === 3);

    const references = second.messages.map(
      (e) => (JSON.parse(e.data) as { reference: string }).reference,
    );
    expect(references.slice(0, 2)).toEqual(missed.map((i) => i.reference));
    expect(second.messages.map((e) => e.id)).not.toContain(lastSeen);
    const ids = second.messages.map((e) => e.id ?? '');
    expect([...ids].sort()).toEqual(ids);
    second.close();
  });

  it('says "resync" when the events after Last-Event-ID are no longer kept', async () => {
    const stream = await connect(await f.auth('viewer@alder.example'), '1-0');
    await stream.ready;
    expect(stream.messages[0]?.event).toBe('resync');
    expect(stream.messages.length).toBeGreaterThan(1);
    stream.close();
  });

  it('ignores a malformed Last-Event-ID rather than failing', async () => {
    const stream = await connect(await f.auth('viewer@alder.example'), 'not-an-id');
    await stream.ready;
    expect(stream.messages).toEqual([]);
    stream.close();
  });

  it('ends the stream when the access token expires, asking to reauthenticate', async () => {
    const shortLived = await bearer({
      sub: f.caller('viewer@birch.example').sub,
      tenantId: BIRCH,
      roles: ['viewer'],
      expiresIn: 2,
    });
    const stream = await connect(shortLived);
    await stream.ready;
    const started = Date.now();
    await stream.ended;

    expect(Date.now() - started).toBeLessThan(5_000);
    expect(stream.messages.at(-1)?.event).toBe('reauthenticate');
  });
});

describe('the Redis subscription', () => {
  it('drops messages on the event channels that are not events', async () => {
    const stream = await connect(await f.auth('viewer@alder.example'));
    await stream.ready;
    const publisher = new Redis(f.env.REDIS_URL ?? '');
    await publisher.publish(eventChannel(ALDER), 'not json');
    await publisher.publish(
      eventChannel(ALDER),
      JSON.stringify({ id: '1-1', type: 'incident.deleted', data: '{}' }),
    );
    publisher.disconnect();
    const incident = await report('reporter@alder.example');

    await stream.waitFor((m) => m.length > 0);
    await delay(300);
    expect(stream.messages.map((e) => e.event)).toEqual(['incident.created']);
    expect(stream.messages[0]?.data).toContain(incident.id);
    stream.close();
  });

  it('replays only the entries it wrote, skipping anything else in the stream', async () => {
    const redis = new Redis(f.env.REDIS_URL ?? '');
    const key = eventStreamKey(ALDER);
    const [latest] = await redis.xrevrange(key, '+', '-', 'COUNT', 1);
    const lastId = latest?.[0] ?? '';
    await redis.xadd(key, '*', 'note', 'written by someone else');
    await redis.xadd(key, '*', 'type', 'incident.deleted', 'data', '{}');
    await redis.xadd(key, '*', 'type', 'incident.created');
    redis.disconnect();
    const incident = await report('reporter@alder.example');

    const stream = await connect(await f.auth('viewer@alder.example'), lastId);
    await stream.ready;
    expect(stream.messages.map((e) => e.event)).toEqual(['incident.created']);
    expect(stream.messages[0]?.data).toContain(incident.id);
    stream.close();
  });

  it('neither loses nor repeats an event published while a replay runs', async () => {
    const url = f.env.REDIS_URL ?? '';
    const redis = new Redis(url);
    const bus = new EventBus(redis);
    const since = await bus.publish(ALDER, 'incident.updated', { step: 0 });
    const missed = await bus.publish(ALDER, 'incident.updated', { step: 1 });

    // The replay waits at a gate until an event has also been published live meanwhile.
    let replayReached: () => void = () => undefined;
    const replayStarted = new Promise<void>((resolve) => {
      replayReached = resolve;
    });
    let openGate: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      openGate = resolve;
    });
    const gated = {
      xrange: async (...args: (string | number)[]) => {
        replayReached();
        await gate;
        return redis.call('XRANGE', ...args);
      },
    } as unknown as Redis;
    const stream = new EventStream({ redis: { url } } as AppConfig, gated);
    try {
      const items = firstValueFrom(
        stream.events(ALDER, since).pipe(
          takeWhile((item: StreamItem) => item.type !== READY_MARKER, true),
          toArray(),
        ),
      );
      await replayStarted;
      const live = await bus.publish(ALDER, 'incident.updated', { step: 2 });
      await delay(300);
      openGate();

      expect((await items).map((item) => ('id' in item ? item.id : item.type))).toEqual([
        missed,
        live,
        READY_MARKER,
      ]);
    } finally {
      await stream.onApplicationShutdown();
      redis.disconnect();
    }
  });

  it('ends the response when the subscription cannot be opened', async () => {
    const app = await createTestApp({
      env: { REDIS_URL: `redis://127.0.0.1:${String(await freePort())}` },
    });
    try {
      const response = await request(app.getHttpServer())
        .get('/api/v1/events')
        .set('Authorization', await bearer({ tenantId: ALDER, roles: ['viewer'] }));
      expect(response.status).toBe(200);
      // The retry hint, then the end: the client reconnects later.
      expect(response.text).toBe('retry: 5000' + LF + LF);
    } finally {
      await app.close();
    }
  });

  it('subscribes on the next client once Redis is reachable again', async () => {
    const port = await freePort();
    const replay = new Redis(f.env.REDIS_URL ?? '');
    const stream = new EventStream(
      { redis: { url: `redis://127.0.0.1:${String(port)}` } } as AppConfig,
      replay,
    );
    // Forwards the port to the Redis container once it is opened below.
    const sockets = new Set<Socket>();
    const forwarder = createServer((client) => {
      const upstream = connectTcp(
        f.redis?.getMappedPort(6379) ?? 0,
        f.redis?.getHost() ?? '127.0.0.1',
      );
      for (const socket of [client, upstream]) {
        sockets.add(socket);
        socket.on('error', () => undefined);
        socket.on('close', () => sockets.delete(socket));
      }
      client.pipe(upstream).pipe(client);
    });
    try {
      await expect(firstValueFrom(stream.events(ALDER, undefined))).rejects.toThrow();

      await new Promise<void>((resolve) => forwarder.listen(port, '127.0.0.1', resolve));
      await expect(firstValueFrom(stream.events(ALDER, undefined))).resolves.toEqual({
        type: READY_MARKER,
        data: '',
      });
    } finally {
      await stream.onApplicationShutdown();
      replay.disconnect();
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => forwarder.close(resolve));
    }
  });
});
