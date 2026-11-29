import { describe, expect, it } from 'vitest';

import { BOM, csvField, toCsv } from './csv.js';

describe('csvField', () => {
  it.each([
    ['plain text as is', 'Spill near bay 3', 'Spill near bay 3'],
    ['a comma in quotes', 'Bay 3, north', '"Bay 3, north"'],
    ['quotes doubled', 'The "upright"', '"The ""upright"""'],
    ['a line break in quotes', 'line one\nline two', '"line one\nline two"'],
    ['empty for null', null, ''],
    ['numbers as digits', 42, '42'],
    ['dates in ISO 8601', new Date('2026-11-20T08:00:00Z'), '2026-11-20T08:00:00.000Z'],
  ])('writes %s', (_label, value, expected) => {
    expect(csvField(value)).toBe(expected);
  });

  it.each(['=HYPERLINK("http://x","click")', '+1+1', '-2+3', '@SUM(A1:A2)', '\tcmd', '\rcmd'])(
    'neutralizes the formula %j with a leading apostrophe',
    (value) => {
      const field = csvField(value);
      expect(field.replace(/^"/, '').startsWith("'")).toBe(true);
    },
  );

  it('does not touch negative numbers passed as numbers', () => {
    expect(csvField(-3)).toBe('-3');
  });
});

describe('toCsv', () => {
  it('writes a BOM, a header and one CRLF-terminated line per row', () => {
    const csv = toCsv(
      [
        { header: 'reference', value: (row: { ref: string; title: string }) => row.ref },
        { header: 'title', value: (row) => row.title },
      ],
      [
        { ref: 'INC-2026-0001', title: 'Spill' },
        { ref: 'INC-2026-0002', title: '=cmd|"/c calc"!A1' },
      ],
    );
    expect(csv).toBe(
      `${BOM}reference,title\r\nINC-2026-0001,Spill\r\nINC-2026-0002,"'=cmd|""/c calc""!A1"\r\n`,
    );
  });
});
