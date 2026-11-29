// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';

import { logEvent } from './log';

const JWT =
  'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJkZW1vIn0.c2lnbmF0dXJlLXZhbHVlLWZvci10ZXN0';

function capture(stream: 'stdout' | 'stderr') {
  const lines: string[] = [];
  vi.spyOn(process[stream], 'write').mockImplementation((chunk: string | Uint8Array) => {
    lines.push(String(chunk));
    return true;
  });
  return () => lines.map((line) => JSON.parse(line) as Record<string, unknown>);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('logEvent', () => {
  it('writes one JSON line: info to stdout, warnings and errors to stderr', () => {
    const out = capture('stdout');
    const err = capture('stderr');
    logEvent('info', 'Signed in', { tenant: 'alder', attempts: 1 });
    logEvent('warn', 'Could not refresh the access token', { error: 'TypeError' });

    expect(out()).toEqual([
      expect.objectContaining({
        level: 'info',
        service: 'safetyboard-web',
        msg: 'Signed in',
        tenant: 'alder',
        attempts: 1,
      }),
    ]);
    expect(err()).toEqual([expect.objectContaining({ level: 'warn', error: 'TypeError' })]);
  });

  it('masks tokens, credentials and emails that reach a message or a field', () => {
    const err = capture('stderr');
    logEvent('error', `Refused Bearer ${JWT} for priya.raman@alder.example`, {
      error: `callback?code=abc123&state=xyz`,
    });

    const [line] = err();
    expect(line?.msg).toBe('Refused Bearer [token] for [email]');
    expect(line?.error).toBe('callback?code=[redacted]&state=[redacted]');
    expect(JSON.stringify(line)).not.toContain(JWT);
  });

  it('never lets a field override the level, time, service or message', () => {
    const out = capture('stdout');
    logEvent('info', 'Signed in', { msg: 'forged', service: 'other', level: 'error' });
    expect(out()[0]).toMatchObject({ msg: 'Signed in', service: 'safetyboard-web', level: 'info' });
  });
});
