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

/** Decodes a cursor and checks it belongs to the same sort order. */
export function decodeCursor(cursor: string, sort: string): Cursor {
  let decoded: unknown;
  try {
    decoded = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch {
    cursorProblem();
  }
  const result = cursorSchema.safeParse(decoded);
  if (!result.success || result.data.s !== sort) cursorProblem();
  return result.data;
}

export function encodeCursor(cursor: Cursor): string {
  return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');
}
