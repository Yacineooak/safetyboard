import { describe, expect, it } from 'vitest';

import { compareStreamIds, formatEvent, STREAM_ID } from './sse.js';

describe('stream ids', () => {
  it('accept only Redis stream ids as Last-Event-ID', () => {
    expect(STREAM_ID.test('1732870000000-0')).toBe(true);
    for (const value of ['', '42', '1-', '-1', '1-2-3', '$', '1732870000000-0\nevent: x']) {
      expect(STREAM_ID.test(value)).toBe(false);
    }
  });

  it('order by milliseconds, then sequence, numerically', () => {
    expect(compareStreamIds('9-0', '10-0')).toBeLessThan(0);
    expect(compareStreamIds('10-2', '10-10')).toBeLessThan(0);
    expect(compareStreamIds('10-10', '10-2')).toBeGreaterThan(0);
    expect(compareStreamIds('10-1', '10-1')).toBe(0);
    expect(compareStreamIds('1732870000001-0', '1732870000000-99')).toBeGreaterThan(0);
  });
});

describe('formatEvent', () => {
  it('writes id, event and data, ended by a blank line', () => {
    expect(formatEvent({ id: '1-0', type: 'incident.created', data: '{"a":1}' })).toBe(
      'id: 1-0\nevent: incident.created\ndata: {"a":1}\n\n',
    );
  });

  it('omits the id of control events, and writes the ready marker as a comment', () => {
    expect(formatEvent({ type: 'resync', data: '{}' })).toBe('event: resync\ndata: {}\n\n');
    expect(formatEvent({ type: 'ready', data: '' })).toBe(': ready\n\n');
  });
});
