/**
 * One JSON line per event on stdout or stderr, like the API's pino output, so both services'
 * logs read the same. Callers pass only what is safe to keep: never tokens, cookies, codes or
 * personal data.
 */
export function logEvent(
  level: 'info' | 'warn' | 'error',
  message: string,
  fields: Readonly<Record<string, string | number | boolean | undefined>> = {},
): void {
  const line = JSON.stringify({
    level,
    time: new Date().toISOString(),
    service: 'safetyboard-web',
    msg: message,
    ...fields,
  });
  if (level === 'info') process.stdout.write(`${line}\n`);
  else process.stderr.write(`${line}\n`);
}
