import { describe, expect, it } from 'vitest';

import {
  forwardedRequestHeaders,
  forwardedResponseHeaders,
  isStateChanging,
  upstreamUrl,
} from './bff-proxy';

const API = 'http://api:4000';

describe('upstreamUrl', () => {
  it('maps the path under /api/v1 and keeps the query', () => {
    expect(upstreamUrl(API, ['incidents'], '?status=reported&limit=20')).toBe(
      'http://api:4000/api/v1/incidents?status=reported&limit=20',
    );
    expect(upstreamUrl(API, ['incidents', 'abc', 'timeline'], '')).toBe(
      'http://api:4000/api/v1/incidents/abc/timeline',
    );
  });

  it('keeps an encoded slash inside its segment', () => {
    expect(upstreamUrl(API, ['sites', 'a/../../admin'], '')).toBe(
      'http://api:4000/api/v1/sites/a%2F..%2F..%2Fadmin',
    );
  });

  it('refuses empty paths and dot segments', () => {
    expect(upstreamUrl(API, [], '')).toBeUndefined();
    expect(upstreamUrl(API, ['..', 'health'], '')).toBeUndefined();
    expect(upstreamUrl(API, ['incidents', '.'], '')).toBeUndefined();
    expect(upstreamUrl(API, ['incidents', ''], '')).toBeUndefined();
  });
});

describe('forwardedRequestHeaders', () => {
  it('passes the listed headers, drops cookies and any Authorization, and adds the bearer', () => {
    const forwarded = forwardedRequestHeaders(
      new Headers({
        accept: 'application/json',
        'content-type': 'application/json',
        'idempotency-key': 'key-1',
        'last-event-id': '1-0',
        'x-request-id': 'req-1',
        'x-forwarded-for': '203.0.113.7',
        cookie: '__Host-sb-session.0=sealed',
        authorization: 'Bearer forged',
        'x-csrf-token': 'csrf',
        'x-forwarded-host': 'evil.example',
      }),
      'access-token',
    );
    expect(Object.fromEntries(forwarded)).toEqual({
      accept: 'application/json',
      authorization: 'Bearer access-token',
      'content-type': 'application/json',
      'idempotency-key': 'key-1',
      'last-event-id': '1-0',
      'x-forwarded-for': '203.0.113.7',
      'x-request-id': 'req-1',
    });
  });
});

describe('forwardedResponseHeaders', () => {
  it('passes content, download, retry and rate-limit headers, and nothing else', () => {
    const forwarded = forwardedResponseHeaders(
      new Headers({
        'content-type': 'text/event-stream; charset=utf-8',
        'content-disposition': 'attachment; filename="a.csv"',
        'retry-after': '12',
        'x-ratelimit-limit-user': '120',
        'x-request-id': 'req-1',
        'set-cookie': 'tracking=1',
        'x-powered-by': 'Express',
        connection: 'keep-alive',
      }),
    );
    expect(Object.fromEntries(forwarded)).toEqual({
      'cache-control': 'private, no-store',
      'content-disposition': 'attachment; filename="a.csv"',
      'content-type': 'text/event-stream; charset=utf-8',
      'retry-after': '12',
      'x-ratelimit-limit-user': '120',
      'x-request-id': 'req-1',
    });
  });

  it("keeps the API's own cache policy", () => {
    expect(
      forwardedResponseHeaders(new Headers({ 'cache-control': 'no-cache' })).get('cache-control'),
    ).toBe('no-cache');
  });
});

describe('isStateChanging', () => {
  it('treats everything but reads as a state change', () => {
    expect(['GET', 'head', 'OPTIONS'].map(isStateChanging)).toEqual([false, false, false]);
    expect(['POST', 'PUT', 'PATCH', 'DELETE'].map(isStateChanging)).toEqual([
      true,
      true,
      true,
      true,
    ]);
  });
});
