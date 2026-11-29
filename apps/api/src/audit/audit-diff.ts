/** JSON as stored in `audit_log.diff`. */
export type JsonValue =
  string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

function json(value: unknown): JsonValue {
  if (value instanceof Date) return value.toISOString();
  if (value === undefined) return null;
  return value as JsonValue;
}

/** Entity properties to record, mapped to the field names the API uses (`siteId` → `site_id`). */
export type AuditedFields<T> = Readonly<Partial<Record<keyof T & string, string>>>;

/** `{ field: { from, to } }` for every audited field whose value changed. */
export function changesBetween<T extends object>(
  before: T,
  after: T,
  fields: AuditedFields<T>,
): Record<string, { from: JsonValue; to: JsonValue }> {
  const changes: Record<string, { from: JsonValue; to: JsonValue }> = {};
  for (const [property, name] of Object.entries(fields) as [keyof T & string, string][]) {
    const from = json(before[property]);
    const to = json(after[property]);
    if (JSON.stringify(from) !== JSON.stringify(to)) changes[name] = { from, to };
  }
  return changes;
}

/** A snapshot of the audited fields, for created and deleted entities. */
export function snapshotOf<T extends object>(
  entity: T,
  fields: AuditedFields<T>,
): Record<string, JsonValue> {
  return Object.fromEntries(
    (Object.entries(fields) as [keyof T & string, string][]).map(([property, name]) => [
      name,
      json(entity[property]),
    ]),
  );
}
