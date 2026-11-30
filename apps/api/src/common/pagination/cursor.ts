import { z } from 'zod';

import { validationProblem } from '../problem/problem-validation.pipe.js';

export const DEFAULT_PAGE_SIZE = 25;
export const MAX_PAGE_SIZE = 100;

/** `limit` and `cursor`, shared by every list endpoint. */
export const pageQueryShape = {
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_PAGE_SIZE)
    .default(DEFAULT_PAGE_SIZE)
    .meta({ description: `Page size, 1-${String(MAX_PAGE_SIZE)}.` }),
  cursor: z
    .string()
    .min(1)
    .max(512)
    .optional()
    .meta({ description: 'The `next_cursor` of the previous page. Opaque.' }),
};

/** A page of results. `next_cursor` is null on the last page. */
export function pageSchema<Item extends z.ZodType>(item: Item, id: string) {
  return z
    .object({
      items: z.array(item),
      next_cursor: z
        .string()
        .nullable()
        .meta({ description: 'Pass as `cursor` to get the next page; null on the last one.' }),
    })
    .meta({ id });
}

export interface Page<T> {
  readonly items: T[];
  readonly next_cursor: string | null;
}

/**
 * One sortable field: the SQL expression to order by, and how its values travel in a cursor.
 * Expressions are fixed strings from an allowlist, never built from client input.
 */
export interface SortField {
  readonly expression: string;
  readonly kind: 'timestamp' | 'date' | 'text' | 'integer';
}

/** `sort=-created_at` style: a leading `-` sorts descending. */
export function sortSchema(fields: readonly string[], fallback: string) {
  const values = fields.flatMap((field) => [field, `-${field}`]);
  return z
    .enum(values as [string, ...string[]])
    .default(fallback)
    .meta({ description: `One of ${values.join(', ')}. A leading - sorts descending.` });
}

export function parseSort(sort: string): { field: string; descending: boolean } {
  return sort.startsWith('-')
    ? { field: sort.slice(1), descending: true }
    : { field: sort, descending: false };
}

const cursorSchema = z.strictObject({ s: z.string(), v: z.string().max(200), id: z.uuid() });
type Cursor = z.infer<typeof cursorSchema>;

function cursorProblem(): never {
  throw validationProblem(
    [
      {
        message: 'Invalid cursor: use the next_cursor of a page sorted the same way.',
        path: ['cursor'],
      },
    ],
    'query',
  );
}

function isCalendarDate(year: number, month: number, day: number): boolean {
  if (year < 1 || month < 1 || month > 12 || day < 1) return false;
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1] ?? 0;
  return day <= days;
}

// PostgreSQL's own text forms (DateStyle ISO), which is how sort values travel in cursors.
const DATE_TEXT = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIMESTAMP_TEXT =
  /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.\d{1,6})?(?:Z|[+-](\d{2})(?::?(\d{2})){0,2})$/;
const INTEGER_TEXT = /^-?\d{1,10}$/;

/**
 * Whether a cursor's sort value can be cast to its field's type. A cursor is opaque but
 * client-held: a value PostgreSQL cannot cast would fail the query (a 500) instead of the
 * request (a 400).
 */
export function fitsSortKind(kind: SortField['kind'], value: string): boolean {
  switch (kind) {
    case 'text':
      return true;
    case 'integer': {
      if (!INTEGER_TEXT.test(value)) return false;
      const number = Number(value);
      return number >= -2_147_483_648 && number <= 2_147_483_647;
    }
    case 'date': {
      const match = DATE_TEXT.exec(value);
      return match !== null && isCalendarDate(Number(match[1]), Number(match[2]), Number(match[3]));
    }
    case 'timestamp': {
      const match = TIMESTAMP_TEXT.exec(value);
      if (match === null) return false;
      const [, year, month, day, hour, minute, second, offsetHours, offsetMinutes] = match;
      return (
        isCalendarDate(Number(year), Number(month), Number(day)) &&
        Number(hour) <= 23 &&
        Number(minute) <= 59 &&
        Number(second) <= 59 &&
        Number(offsetHours ?? 0) <= 15 &&
        Number(offsetMinutes ?? 0) <= 59
      );
    }
  }
}

/**
 * Decodes a cursor and checks it belongs to the same sort order, and, given the field's kind,
 * that its value fits that field.
 */
export function decodeCursor(cursor: string, sort: string, kind?: SortField['kind']): Cursor {
  let decoded: unknown;
  try {
    decoded = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch {
    cursorProblem();
  }
  const result = cursorSchema.safeParse(decoded);
  if (!result.success || result.data.s !== sort) cursorProblem();
  if (kind !== undefined && !fitsSortKind(kind, result.data.v)) cursorProblem();
  return result.data;
}

export function encodeCursor(cursor: Cursor): string {
  return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');
}
