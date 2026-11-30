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

  // Excel in a locale whose list separator is ';' splits `Spill;=1+1;x` into three cells.
  it.each([
    'Spill;=1+1;x',
    "Spill; =cmd|' /C calc'!A0",
    'Spill\t@SUM(A1:A2)',
    'a;+1+1',
    'a;-2+3',
    'a;\t =1',
    'Spill\n=1+1',
    '=a;=b',
  ])('neutralizes a formula after an inner separator in %j', (value) => {
    const field = csvField(value).replace(/^"|"$/g, '');
    for (const cell of field.split(/[;\t\r\n]/)) {
      expect(/^[ \t]*[=+\-@]/.test(cell), JSON.stringify(cell)).toBe(false);
    }
  });

  it.each([
    ['Bay 3; north wall', 'Bay 3; north wall'],
    ['Spill; 3 drums', 'Spill; 3 drums'],
    ['Spill, bay 3', '"Spill, bay 3"'],
    ['Pressure = 3 bar', 'Pressure = 3 bar'],
    ['Temp; -5 C', "Temp; '-5 C"],
  ])('leaves ordinary text as it was: %j', (value, expected) => {
    expect(csvField(value)).toBe(expected);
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

  it('gives a semicolon-splitting spreadsheet no cell that starts like a formula', () => {
    const csv = toCsv(
      [
        { header: 'reference', value: (row: { ref: string; title: string }) => row.ref },
        { header: 'title', value: (row) => row.title },
      ],
      [{ ref: 'INC-2026-0003', title: 'Spill;=1+1;x' }],
    );
    const row = csv.split('\r\n')[1] ?? '';
    expect(row).toBe("INC-2026-0003,Spill;'=1+1;x");
    for (const cell of row.split(';')) expect(/^[=+\-@]/.test(cell)).toBe(false);
  });
});
