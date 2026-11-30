import { EventEmitter } from 'node:events';

import type { Request, Response } from 'express';
import { Observable, Subject } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Principal } from '../auth/principal.js';
import type { TenantId } from '../tenancy/tenant-id.js';
import type { EventStream } from './event-stream.js';
import { EventsController } from './events.controller.js';
import type { StreamItem } from './sse.js';

const TENANT = '8c670997-b241-4217-b1b9-0f25fffe5ec1' as TenantId;

/** The stream as the controller sees it, counting who listens. */
class FakeStream {
  readonly items = new Subject<StreamItem>();
  listeners = 0;

  events(): Observable<StreamItem> {
    return new Observable<StreamItem>((subscriber) => {
      this.listeners += 1;
      const inner = this.items.subscribe(subscriber);
      return () => {
        this.listeners -= 1;
        inner.unsubscribe();
      };
    });
  }
}

/** Just enough of Express's request and response: their state, and the events they emit. */
function connection(state: { readonly gone?: boolean } = {}) {
  const request = Object.assign(new EventEmitter(), {
    headers: {},
    destroyed: state.gone === true,
  });
  const written: string[] = [];
  const response = Object.assign(new EventEmitter(), {
    destroyed: state.gone === true,
    writableEnded: false,
    status: vi.fn(),
    setHeader: vi.fn(),
    flushHeaders: vi.fn(),
    write: vi.fn((chunk: string) => {
      written.push(chunk);
      return true;
    }),
    end: vi.fn(() => {
      response.writableEnded = true;
    }),
  });
  return {
    request,
    response,
    written,
    disconnect() {
      request.destroyed = true;
      response.destroyed = true;
      request.emit('close');
      response.emit('close');
    },
  };
}

function principal(expiresInMs: number): Principal {
  return {
    subject: 'sub-1',
    tenantId: TENANT,
    roles: ['viewer'],
    expiresAt: new Date(Date.now() + expiresInMs),
  };
}

let stream: FakeStream;
let controller: EventsController;

beforeEach(() => {
  vi.useFakeTimers();
  stream = new FakeStream();
  controller = new EventsController(stream as unknown as EventStream);
});

afterEach(() => {
  vi.useRealTimers();
});

function open(client: ReturnType<typeof connection>, expiresInMs = 60 * 60_000) {
  controller.subscribe(
    principal(expiresInMs),
    client.request as unknown as Request,
    client.response as unknown as Response,
  );
}

describe('EventsController.subscribe', () => {
  it('streams events with a heartbeat while the client is there', () => {
    const client = connection();
    open(client);
    expect(stream.listeners).toBe(1);
    stream.items.next({ id: '1-0', type: 'incident.created', data: '{}' });
    vi.advanceTimersByTime(25_000);
    expect(client.written.join('')).toContain('event: incident.created');
    expect(client.written.join('')).toContain(': keep-alive');
  });

  it('starts nothing for a client that left while the guards ran', () => {
    const client = connection({ gone: true });
    open(client);
    expect(stream.listeners).toBe(0);
    expect(client.response.flushHeaders).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('releases the subscription and every timer when the client leaves', () => {
    const client = connection();
    open(client);
    client.disconnect();
    expect(stream.listeners).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('ends at token expiry, releasing everything even if the socket never finishes', () => {
    const client = connection();
    open(client, 1_000);
    vi.advanceTimersByTime(1_000);
    expect(client.written.at(-1)).toBe('event: reauthenticate\ndata: {}\n\n');
    expect(client.response.end).toHaveBeenCalledTimes(1);
    expect(stream.listeners).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('ends the response and stops the heartbeat when the subscription fails', () => {
    const client = connection();
    open(client);
    stream.items.error(new Error('redis down'));
    expect(client.response.end).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
    // A later 'close' changes nothing.
    client.disconnect();
    expect(client.response.end).toHaveBeenCalledTimes(1);
  });
});
