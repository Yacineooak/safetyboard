import { describe, expect, it } from 'vitest';

import { ProblemException } from '../problem/problem.exception.js';
import {
  decodeCursor,
  encodeCursor,
  fitsSortKind,
  pageQueryShape,
  parseSort,
  sortSchema,
} from './cursor.js';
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

  it('reject a value its field could not hold, rather than failing the query', () => {
    const cursor = (v: string) => encodeCursor({ s: 'created_at', v, id: ID });
    for (const v of ['yesterday', '2026-13-01 00:00:00+00', '2026-02-30 10:00:00+00', '']) {
      expect(() => decodeCursor(cursor(v), 'created_at', 'timestamp'), v).toThrow(ProblemException);
    }
    expect(decodeCursor(cursor('2026-11-29 10:00:00.123456+00'), 'created_at', 'timestamp').v).toBe(
      '2026-11-29 10:00:00.123456+00',
    );
    // The same value is fine as text.
    expect(decodeCursor(cursor('yesterday'), 'created_at', 'text').v).toBe('yesterday');
  });
});

describe('fitsSortKind', () => {
  it.each([
    ['timestamp', '2026-11-29 10:00:00+00', true],
    ['timestamp', '2026-11-29 10:00:00.5-05:30', true],
    ['timestamp', '2024-02-29 23:59:59.999999+14', true],
    ['timestamp', '2026-11-29T10:00:00Z', true],
    ['timestamp', '2025-02-29 10:00:00+00', false],
    ['timestamp', '2026-11-29 24:00:00+00', false],
    ['timestamp', '2026-11-29 10:60:00+00', false],
    ['timestamp', '2026-11-29 10:00:00+16', false],
    ['timestamp', '0000-01-01 00:00:00+00', false],
    ['timestamp', '2026-11-29', false],
    ['date', '2026-11-29', true],
    ['date', '2000-02-29', true],
    ['date', '1900-02-29', false],
    ['date', '2026-11-31', false],
    ['date', '2026-1-1', false],
    ['integer', '0', true],
    ['integer', '-2147483648', true],
    ['integer', '2147483648', false],
    ['integer', '1e3', false],
    ['integer', '', false],
    ['text', 'anything at all', true],
  ] as const)('%s %j fits: %s', (kind, value, fits) => {
    expect(fitsSortKind(kind, value)).toBe(fits);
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
