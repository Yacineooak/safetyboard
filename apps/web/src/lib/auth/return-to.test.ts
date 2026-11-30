import { describe, expect, it } from 'vitest';

import { DEFAULT_RETURN_TO, isSafeReturnTo, safeReturnTo } from './return-to';

describe('safeReturnTo', () => {
  it('keeps a path on this origin, with its query and fragment', () => {
    expect(safeReturnTo('/incidents?status=reported#top')).toBe('/incidents?status=reported#top');
    expect(safeReturnTo('/')).toBe('/');
  });

  it('refuses anything that could leave the site', () => {
    for (const value of [
      'https://evil.example/',
      '//evil.example/path',
      '/\\evil.example',
      '\\\\evil.example',
      'javascript:alert(1)',
      'incidents',
      '',
    ]) {
      expect(safeReturnTo(value)).toBe(DEFAULT_RETURN_TO);
    }
  });

  it('refuses paths that only become another host once dot segments are removed', () => {
    for (const value of [
      '/.//evil.example/',
      '/./%2F/evil.example',
      '/x/..//evil.example/',
      '/%2e//evil.example',
      '/%2E%2E//evil.example',
      '/a/../..//evil.example',
    ]) {
      const kept = safeReturnTo(value);
      expect(kept.startsWith('//')).toBe(false);
      expect(new URL(kept, 'https://app.example').origin).toBe('https://app.example');
    }
    expect(safeReturnTo('/.//evil.example/')).toBe(DEFAULT_RETURN_TO);
  });

  it('keeps normalized paths that stay here, and recognizes them', () => {
    expect(safeReturnTo('/incidents/./new')).toBe('/incidents/new');
    expect(safeReturnTo('/a/../incidents')).toBe('/incidents');
    expect(isSafeReturnTo('/incidents?status=reported')).toBe(true);
    expect(isSafeReturnTo('/.//evil.example/')).toBe(false);
    expect(isSafeReturnTo('//evil.example')).toBe(false);
    expect(isSafeReturnTo('/incidents/./new')).toBe(false);
  });

  it('refuses control characters, which could split a header', () => {
    expect(safeReturnTo(`/incidents${String.fromCharCode(13, 10)}Set-Cookie: x=1`)).toBe(
      DEFAULT_RETURN_TO,
    );
    expect(safeReturnTo(`/a${String.fromCharCode(0)}`)).toBe(DEFAULT_RETURN_TO);
  });

  it('never returns to the sign-in routes, which would loop', () => {
    expect(safeReturnTo('/login')).toBe(DEFAULT_RETURN_TO);
    expect(safeReturnTo('/api/auth/login?returnTo=/')).toBe(DEFAULT_RETURN_TO);
    expect(safeReturnTo('/api/auth/callback?code=x')).toBe(DEFAULT_RETURN_TO);
  });

  it('falls back when nothing usable was given', () => {
    expect(safeReturnTo(null)).toBe(DEFAULT_RETURN_TO);
    expect(safeReturnTo(undefined)).toBe(DEFAULT_RETURN_TO);
    expect(safeReturnTo(`/${'a'.repeat(3_000)}`)).toBe(DEFAULT_RETURN_TO);
  });
});
