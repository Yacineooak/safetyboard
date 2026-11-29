import { ConfigError, parseDatabaseAdminEnv, type DatabaseAdminConfig } from '../../config/env.js';

/** A one-line reason. Connection failures can be an AggregateError with an empty message. */
function reasonOf(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const code = (error as { code?: unknown }).code;
  return error.message || (typeof code === 'string' ? code : error.name);
}

/**
 * Shared wrapper for the database commands: validates the environment, runs the command and
 * exits non-zero with the reason on failure. Connection URLs are never printed.
 */
export async function runCommand(
  name: string,
  command: (config: DatabaseAdminConfig) => Promise<readonly string[]>,
): Promise<void> {
  try {
    const lines = await command(parseDatabaseAdminEnv(process.env));
    for (const line of lines) process.stdout.write(`${name}: ${line}\n`);
  } catch (error) {
    process.stderr.write(`${name} failed: ${reasonOf(error)}\n`);
    if (error instanceof ConfigError) {
      process.stderr.write('Set it in apps/api/.env (see apps/api/.env.example).\n');
    }
    process.exitCode = 1;
  }
}
