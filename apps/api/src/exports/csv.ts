/** UTF-8 byte order mark: spreadsheet applications then read the file as UTF-8. */
export const BOM = String.fromCharCode(0xfeff);

// A cell starting with one of these is evaluated as a formula by spreadsheet applications
// (OWASP "CSV injection"): `=HYPERLINK(...)` in a title would run on the reader's machine.
const FORMULA_START = /^[=+\-@\t\r]/;

// A cell can also start in the middle of a field. Excel splits a CSV on the locale's list
// separator, `;` in much of Europe, and imports or pastes may split on a tab or a line break:
// `Spill;=1+1` then opens as two cells, the second a formula. Such a formula character,
// after any spaces, gets the same apostrophe.
const FORMULA_AFTER_SEPARATOR = /([;\t\r\n][ \t]*)(?=[=+\-@])/g;

/**
 * One RFC 4180 field. Text that starts like a formula, there or after a separator some
 * spreadsheet splits on, gets an apostrophe in front of the formula character, which
 * spreadsheets display as text; values with a comma, quote or line break are quoted, with
 * quotes doubled.
 */
export function csvField(value: string | number | Date | null | undefined): string {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'string') {
    // Generated values, never text a user wrote: a negative number stays a number.
    return value instanceof Date ? value.toISOString() : String(value);
  }
  const lead = FORMULA_START.test(value) ? `'${value}` : value;
  const safe = lead.replace(FORMULA_AFTER_SEPARATOR, "$1'");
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
