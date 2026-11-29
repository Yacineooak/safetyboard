import { redactLogText } from '@safetyboard/shared';

/**
 * One JSON line per event on stdout or stderr, like the API's pino output, so both services'
 * logs read the same. Callers pass only what is safe to keep: never tokens, cookies, codes or
 * personal data. As a safety net, text values still go through `redactLogText`, which masks
 * tokens, credentials and email addresses.
 */
/** Keys every line sets itself; fields cannot replace them. */
const RESERVED = new Set(['level', 'time', 'service', 'msg']);

export function logEvent(
  level: 'info' | 'warn' | 'error',
  message: string,
  fields: Readonly<Record<string, string | number | boolean | undefined>> = {},
): void {
  const safe = Object.fromEntries(
    Object.entries(fields)
      .filter(([key]) => !RESERVED.has(key))
      .map(([key, value]) => [key, typeof value === 'string' ? redactLogText(value) : value]),
  );
  const line = JSON.stringify({
    level,
    time: new Date().toISOString(),
    service: 'safetyboard-web',
    msg: redactLogText(message),
    ...safe,
  });
  if (level === 'info') process.stdout.write(`${line}\n`);
  else process.stderr.write(`${line}\n`);
}
