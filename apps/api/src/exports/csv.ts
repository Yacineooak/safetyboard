/** UTF-8 byte order mark: spreadsheet applications then read the file as UTF-8. */
export const BOM = String.fromCharCode(0xfeff);

// A cell starting with one of these is evaluated as a formula by spreadsheet applications
// (OWASP "CSV injection"): `=HYPERLINK(...)` in a title would run on the reader's machine.
const FORMULA_START = /^[=+\-@\t\r]/;

/**
 * One RFC 4180 field. Values that start like a formula get a leading apostrophe, which
 * spreadsheets display as text; values with a comma, quote or line break are quoted, with
 * quotes doubled.
 */
export function csvField(value: string | number | Date | null | undefined): string {
  if (value === null || value === undefined) return '';
  const text =
    value instanceof Date ? value.toISOString() : typeof value === 'number' ? String(value) : value;
  const safe = typeof value === 'string' && FORMULA_START.test(text) ? `'${text}` : text;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** A whole CSV document: BOM, header row, data rows, CRLF line endings. */
export function toCsv<Row>(
  columns: readonly {
    readonly header: string;
    readonly value: (row: Row) => string | number | Date | null;
  }[],
  rows: readonly Row[],
): string {
  const lines = [
    columns.map((column) => csvField(column.header)).join(','),
    ...rows.map((row) => columns.map((column) => csvField(column.value(row))).join(',')),
  ];
  return `${BOM}${lines.join('\r\n')}\r\n`;
}
