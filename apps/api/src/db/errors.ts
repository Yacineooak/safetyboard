import { QueryFailedError } from 'typeorm';

/**
 * The constraint a statement violated, for `23505 unique_violation` and
 * `23503 foreign_key_violation`, or undefined for any other error.
 */
export function violatedConstraint(error: unknown): string | undefined {
  if (!(error instanceof QueryFailedError)) return undefined;
  const driver = error.driverError as { code?: unknown; constraint?: unknown } | undefined;
  if (driver?.code !== '23505' && driver?.code !== '23503') return undefined;
  return typeof driver.constraint === 'string' ? driver.constraint : undefined;
}

/**
 * Maps a violated constraint to the problem a client should see (a duplicate name, a row
 * still in use), and returns every other error unchanged: `throw translateViolation(e, ...)`.
 */
export function translateViolation(
  error: unknown,
  problems: Readonly<Record<string, () => Error>>,
): unknown {
  const constraint = violatedConstraint(error);
  const problem = constraint === undefined ? undefined : problems[constraint];
  return problem === undefined ? error : problem();
}
