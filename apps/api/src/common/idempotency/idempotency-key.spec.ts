import { describe, expect, it } from 'vitest';

import { ProblemException } from '../problem/problem.exception.js';
import { idempotencyKeyOf, requestHash } from './idempotency-key.js';

const USER = '55c3b478-763e-492a-ac82-35c7a7358c25';

describe('requestHash', () => {
  it('is the same for equal bodies, whatever the key order', () => {
    const a = requestHash(USER, { title: 'x', nested: { b: 1, a: [2, { d: 3, c: 4 }] } });
    const b = requestHash(USER, { nested: { a: [2, { c: 4, d: 3 }], b: 1 }, title: 'x' });
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });

  it('differs for another body or another caller', () => {
    const base = requestHash(USER, { title: 'x' });
    expect(requestHash(USER, { title: 'y' })).not.toBe(base);
    expect(requestHash('f4bb00cf-64f8-4535-b9a2-71149ec141f7', { title: 'x' })).not.toBe(base);
    // Array order is meaningful.
    expect(requestHash(USER, { tags: [1, 2] })).not.toBe(requestHash(USER, { tags: [2, 1] }));
  });

  it('ignores properties that are undefined, as JSON does', () => {
    expect(requestHash(USER, { title: 'x', note: undefined })).toBe(
      requestHash(USER, { title: 'x' }),
    );
  });
});

describe('idempotencyKeyOf', () => {
  it('accepts header-safe keys and the first of repeated headers', () => {
    expect(idempotencyKeyOf(undefined)).toBeUndefined();
    expect(idempotencyKeyOf('3f1c8a0e-9a8f-4c2b-b0b1-2f6b9a7d1e55')).toBe(
      '3f1c8a0e-9a8f-4c2b-b0b1-2f6b9a7d1e55',
    );
    expect(idempotencyKeyOf(['retry:1', 'retry:2'])).toBe('retry:1');
  });

  it.each(['', 'has space', 'a'.repeat(256), 'quote"', 'newline\n'])(
    'rejects %j with 400',
    (key) => {
      expect(() => idempotencyKeyOf(key)).toThrow(ProblemException);
    },
  );
});
