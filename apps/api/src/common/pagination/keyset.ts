import type { ObjectLiteral, SelectQueryBuilder } from 'typeorm';

import { decodeCursor, encodeCursor, parseSort, type SortField } from './cursor.js';

const SQL_TYPE: Readonly<Record<SortField['kind'], string>> = {
  timestamp: 'timestamptz',
  date: 'date',
  text: 'text',
  integer: 'integer',
};

/**
 * Keyset pagination: orders by the field, then by `id` as a unique tiebreaker, and continues
 * strictly after the cursor's position. Stable under concurrent inserts, unlike offsets.
 */
export async function paginate<Entity extends ObjectLiteral & { id: string }>(
  query: SelectQueryBuilder<Entity>,
  options: {
    readonly alias: string;
    readonly sort: string;
    readonly fields: Readonly<Record<string, SortField>>;
    readonly limit: number;
    readonly cursor: string | undefined;
  },
): Promise<{ rows: Entity[]; nextCursor: string | null }> {
  const { field, descending } = parseSort(options.sort);
  const sortField = options.fields[field];
  if (sortField === undefined) throw new Error(`Unknown sort field ${field}`);
  const direction = descending ? 'DESC' : 'ASC';
  const id = `${options.alias}.id`;

  // The sort value travels as PostgreSQL's own text form: a JavaScript Date would drop the
  // microseconds of a timestamptz, and rows within the same millisecond would be skipped.
  query.addSelect(`(${sortField.expression})::text`, 'sort_value');
  if (options.cursor !== undefined) {
    const after = decodeCursor(options.cursor, options.sort, sortField.kind);
    const type = SQL_TYPE[sortField.kind];
    query.andWhere(
      `(${sortField.expression}, ${id}) ${descending ? '<' : '>'} ` +
        `(CAST(:cursorValue AS ${type}), CAST(:cursorId AS uuid))`,
      { cursorValue: after.v, cursorId: after.id },
    );
  }
  query
    .orderBy(sortField.expression, direction)
    .addOrderBy(id, direction)
    .take(undefined)
    .limit(options.limit + 1);

  const { entities, raw } = await query.getRawAndEntities<{ sort_value: unknown }>();
  const hasMore = entities.length > options.limit;
  const rows = entities.slice(0, options.limit);
  const last = rows.at(-1);
  const lastRaw = raw[rows.length - 1];
  const nextCursor =
    hasMore && last !== undefined && lastRaw !== undefined
      ? encodeCursor({
          s: options.sort,
          v: String(lastRaw.sort_value),
          id: last.id,
        })
      : null;
  return { rows, nextCursor };
}
