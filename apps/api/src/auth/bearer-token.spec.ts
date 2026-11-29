import { describe, expect, it } from 'vitest';

import { bearerTokenOf, MAX_TOKEN_LENGTH } from './bearer-token.js';

const TOKEN = 'eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ4In0.c2lnbmF0dXJl';

describe('bearerTokenOf', () => {
  it.each([
    [`Bearer ${TOKEN}`],
    [`bearer ${TOKEN}`],
    [`BEARER   ${TOKEN}`],
    [`Bearer ${TOKEN} `],
    ['Bearer abc-._~+/=='],
  ])('reads the token from %j', (header) => {
    expect(bearerTokenOf(header)).toEqual({ token: header.trim().split(/ +/)[1] });
  });

  it.each([
    ['no header', undefined],
    ['an empty header', ''],
    ['another scheme', `Basic ${TOKEN}`],
    ['a scheme that only starts with Bearer', `BearerX ${TOKEN}`],
    ['a bare token', TOKEN],
  ])('reports %s as missing', (_label, header) => {
    expect(bearerTokenOf(header)).toEqual({ failure: 'missing' });
  });

  it.each([
    ['no token', 'Bearer'],
    ['only spaces', 'Bearer    '],
    ['two tokens', `Bearer ${TOKEN} ${TOKEN}`],
    ['characters outside token68', 'Bearer abc"def'],
    ['padding in the middle', 'Bearer ab=cd'],
    ['a tab separator', `Bearer\t${TOKEN}`],
  ])('reports %s as malformed', (_label, header) => {
    expect(bearerTokenOf(header)).toEqual({ failure: 'malformed' });
  });

  it('rejects oversized tokens before any parsing', () => {
    expect(bearerTokenOf(`Bearer ${'a'.repeat(MAX_TOKEN_LENGTH)}`)).toEqual({
      token: 'a'.repeat(MAX_TOKEN_LENGTH),
    });
    expect(bearerTokenOf(`Bearer ${'a'.repeat(MAX_TOKEN_LENGTH + 1)}`)).toEqual({
      failure: 'malformed',
    });
  });
});
