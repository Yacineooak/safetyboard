import { describe, expect, it } from 'vitest';

import { ProblemException } from '../problem/problem.exception.js';
import { decodeCursor, encodeCursor, pageQueryShape, parseSort, sortSchema } from './cursor.js';
import { containsPattern } from './search.js';

const ID = '8c670997-b241-4217-b1b9-0f25fffe5ec1';

describe('cursors', () => {
  it('round-trip the sort, the position and the tiebreaker id', () => {
    const cursor = encodeCursor({ s: '-created_at', v: '2026-11-29 10:00:00.123456+00', id: ID });
    expect(cursor).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeCursor(cursor, '-created_at')).toEqual({
      s: '-created_at',
      v: '2026-11-29 10:00:00.123456+00',
      id: ID,
    });
  });

  it.each([
    ['garbage', 'not base64 json'],
    ['valid base64 of something else', Buffer.from('[1,2]').toString('base64url')],
    [
      'an extra field',
      Buffer.from(JSON.stringify({ s: 'name', v: 'a', id: ID, x: 1 })).toString('base64url'),
    ],
    [
      'a non-uuid id',
      Buffer.from(JSON.stringify({ s: 'name', v: 'a', id: "1' OR '1'='1" })).toString('base64url'),
    ],
  ])('reject %s as a 400 on the cursor parameter', (_label, cursor) => {
    try {
      decodeCursor(cursor, 'name');
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(ProblemException);
      expect((error as ProblemException).extensions.errors).toEqual([
        expect.objectContaining({ pointer: '#/cursor', location: 'query' }),
      ]);
    }
  });

  it('reject a cursor made for another sort order', () => {
    const cursor = encodeCursor({ s: 'name', v: 'a', id: ID });
    expect(() => decodeCursor(cursor, '-name')).toThrow(ProblemException);
  });
});

describe('sorting and page size', () => {
  it('accepts each field ascending or descending, and defaults', () => {
    const sort = sortSchema(['name', 'created_at'], '-created_at');
    expect(sort.parse(undefined)).toBe('-created_at');
    expect(sort.parse('name')).toBe('name');
    expect(sort.safeParse('title').success).toBe(false);
    expect(parseSort('-created_at')).toEqual({ field: 'created_at', descending: true });
    expect(parseSort('name')).toEqual({ field: 'name', descending: false });
  });

  it('bounds the page size', () => {
    expect(pageQueryShape.limit.parse(undefined)).toBe(25);
    expect(pageQueryShape.limit.parse('100')).toBe(100);
    expect(pageQueryShape.limit.safeParse('101').success).toBe(false);
    expect(pageQueryShape.limit.safeParse('0').success).toBe(false);
  });
});

describe('containsPattern', () => {
  it('matches anywhere and takes wildcards literally', () => {
    expect(containsPattern('bay 3')).toBe('%bay 3%');
    expect(containsPattern('50%_off')).toBe(String.raw`%50\%\_off%`);
    expect(containsPattern(String.raw`a\b`)).toBe(String.raw`%a\\b%`);
  });
});
