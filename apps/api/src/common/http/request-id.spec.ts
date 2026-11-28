import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';

import { describe, expect, it, vi } from 'vitest';

import {
  REQUEST_ID_HEADER,
  requestIdMiddleware,
  requestIdOf,
  resolveRequestId,
} from './request-id.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function exchange(headers: Record<string, string> = {}): [IncomingMessage, ServerResponse] {
  const req = new IncomingMessage(new Socket());
  req.headers = headers;
  return [req, new ServerResponse(req)];
}

describe('resolveRequestId', () => {
  it.each(['abc', 'web-01HZX8.9_7', 'a'.repeat(128)])('keeps a safe incoming id %j', (id) => {
    expect(resolveRequestId(id)).toBe(id);
  });

  it.each([
    ['missing', undefined],
    ['empty', ''],
    ['too long', 'a'.repeat(129)],
    ['header injection', 'abc\r\nSet-Cookie: x=1'],
    ['log injection', 'abc" level=error'],
    ['non-ASCII', 'idé'],
  ])('replaces a %s id with a fresh UUID', (_case, id) => {
    expect(resolveRequestId(id)).toMatch(UUID);
  });

  it('uses the first value of a repeated header', () => {
    expect(resolveRequestId(['first', 'second'])).toBe('first');
  });
});

describe('requestIdMiddleware', () => {
  it('records the id on the request and echoes it in the response header', () => {
    const [req, res] = exchange({ [REQUEST_ID_HEADER]: 'trace-123' });
    const next = vi.fn();

    requestIdMiddleware(req, res, next);

    expect(req.id).toBe('trace-123');
    expect(res.getHeader(REQUEST_ID_HEADER)).toBe('trace-123');
    expect(next).toHaveBeenCalledOnce();
  });

  it('generates an id when the caller did not send one', () => {
    const [req, res] = exchange();
    requestIdMiddleware(req, res, () => undefined);
    expect(req.id).toMatch(UUID);
    expect(res.getHeader(REQUEST_ID_HEADER)).toBe(req.id);
  });
});

describe('requestIdOf', () => {
  it('prefers the id recorded on the request', () => {
    const [req, res] = exchange();
    req.id = 'from-request';
    res.setHeader(REQUEST_ID_HEADER, 'from-header');
    expect(requestIdOf(req, res)).toBe('from-request');
  });

  it('falls back to the response header, then to a fresh id', () => {
    const [req, res] = exchange();
    res.setHeader(REQUEST_ID_HEADER, 'from-header');
    expect(requestIdOf(req, res)).toBe('from-header');
    expect(requestIdOf(exchange()[0])).toMatch(UUID);
  });
});
