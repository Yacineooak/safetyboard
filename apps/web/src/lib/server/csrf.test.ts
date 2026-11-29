import { describe, expect, it } from 'vitest';

import { csrfTokensMatch, isCrossSiteRead, newCsrfToken, requestOrigin } from './csrf';

const APP = 'http://localhost:3000';
const headers = (values: Record<string, string>) => new Headers(values);

describe('CSRF tokens', () => {
  it('are 256 random URL-safe bits, different every time', () => {
    const token = newCsrfToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(newCsrfToken()).not.toBe(token);
  });

  it('match only the exact same value', () => {
    const token = newCsrfToken();
    expect(csrfTokensMatch(token, token)).toBe(true);
    expect(csrfTokensMatch(`${token}x`, token)).toBe(false);
    expect(csrfTokensMatch(token.slice(1), token)).toBe(false);
    expect(csrfTokensMatch(newCsrfToken(), token)).toBe(false);
  });

  it('never match when either side is missing or empty', () => {
    expect(csrfTokensMatch(undefined, 'a')).toBe(false);
    expect(csrfTokensMatch(null, 'a')).toBe(false);
    expect(csrfTokensMatch('', '')).toBe(false);
    expect(csrfTokensMatch('a', '')).toBe(false);
  });
});

describe('requestOrigin', () => {
  it('trusts fetch metadata first, and only same-origin', () => {
    expect(requestOrigin(headers({ 'sec-fetch-site': 'same-origin' }), APP)).toBe('same-origin');
    for (const site of ['same-site', 'cross-site', 'none']) {
      // Even with a matching Origin: the browser's own metadata wins.
      expect(requestOrigin(headers({ 'sec-fetch-site': site, origin: APP }), APP)).toBe(
        'cross-origin',
      );
    }
  });

  it('falls back to Origin when fetch metadata is absent', () => {
    expect(requestOrigin(headers({ origin: APP }), APP)).toBe('same-origin');
    expect(requestOrigin(headers({ origin: 'http://localhost:3001' }), APP)).toBe('cross-origin');
    expect(requestOrigin(headers({ origin: 'https://localhost:3000' }), APP)).toBe('cross-origin');
    // Sandboxed frames and some redirects send an opaque origin.
    expect(requestOrigin(headers({ origin: 'null' }), APP)).toBe('cross-origin');
  });

  it('reports an unknown origin when the request carries neither', () => {
    expect(requestOrigin(headers({}), APP)).toBe('unknown');
  });
});

describe('isCrossSiteRead', () => {
  it('refuses reads embedded by another site, and allows typed URLs and the app itself', () => {
    expect(isCrossSiteRead(headers({ 'sec-fetch-site': 'cross-site' }))).toBe(true);
    expect(isCrossSiteRead(headers({ 'sec-fetch-site': 'same-site' }))).toBe(true);
    expect(isCrossSiteRead(headers({ 'sec-fetch-site': 'same-origin' }))).toBe(false);
    expect(isCrossSiteRead(headers({ 'sec-fetch-site': 'none' }))).toBe(false);
    expect(isCrossSiteRead(headers({}))).toBe(false);
  });
});
