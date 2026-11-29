import { describe, expect, it } from 'vitest';

import { singleFlight } from './single-flight';

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason: unknown) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('singleFlight', () => {
  it('runs one call for concurrent callers with the same key', async () => {
    const gate = deferred<string>();
    const calls: string[] = [];
    const refresh = singleFlight(
      (key) => {
        calls.push(key);
        return gate.promise;
      },
      { reuseMs: 1_000 },
    );

    const results = Promise.all([refresh('rt-1'), refresh('rt-1'), refresh('rt-1')]);
    gate.resolve('new tokens');

    expect(await results).toEqual(['new tokens', 'new tokens', 'new tokens']);
    expect(calls).toEqual(['rt-1']);
  });

  it('hands the result to late callers for a while, then calls again', async () => {
    let time = 0;
    let count = 0;
    const refresh = singleFlight(
      () => {
        count += 1;
        return Promise.resolve(`tokens ${String(count)}`);
      },
      { reuseMs: 30_000, now: () => time },
    );

    expect(await refresh('rt-1')).toBe('tokens 1');
    time = 29_999;
    expect(await refresh('rt-1')).toBe('tokens 1');
    time = 30_000;
    expect(await refresh('rt-1')).toBe('tokens 2');
  });

  it('keeps different keys apart', async () => {
    const refresh = singleFlight((key) => Promise.resolve(`for ${key}`), { reuseMs: 1_000 });
    expect(await Promise.all([refresh('a'), refresh('b')])).toEqual(['for a', 'for b']);
  });

  it('shares a failure with concurrent callers, and does not remember it', async () => {
    const gate = deferred<string>();
    let count = 0;
    const refresh = singleFlight(
      () => {
        count += 1;
        return count === 1 ? gate.promise : Promise.resolve('recovered');
      },
      { reuseMs: 1_000 },
    );

    const both = Promise.allSettled([refresh('rt'), refresh('rt')]);
    gate.reject(new Error('invalid_grant'));
    expect((await both).map((result) => result.status)).toEqual(['rejected', 'rejected']);
    expect(await refresh('rt')).toBe('recovered');
  });
});
