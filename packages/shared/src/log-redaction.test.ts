import { describe, expect, it } from 'vitest';

import { redactLogText } from './log-redaction.js';

// Synthetic values only: a token-shaped string, not a real one.
const JWT =
  'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJkZW1vIiwidGVuYW50X2lkIjoieCJ9.c2lnbmF0dXJlLXZhbHVl';

describe('redactLogText', () => {
  it('masks JSON Web Tokens wherever they appear', () => {
    expect(redactLogText(`invalid token ${JWT} for request`)).toBe(
      'invalid token [token] for request',
    );
    expect(redactLogText(`{"id_token":"${JWT}"}`)).toBe('{"id_token":"[token]"}');
  });

  it('masks Authorization header values', () => {
    expect(redactLogText('Authorization: Bearer opaque-access-token-value')).toBe(
      'Authorization: Bearer [token]',
    );
    expect(redactLogText('basic ZGVtbzpkZW1vLW9ubHk=')).toBe('basic [token]');
  });

  it('masks credentials in connection strings and URLs', () => {
    expect(
      redactLogText('connect ECONNREFUSED postgres://safetyboard_app:demo-only-app@db:5432/x'),
    ).toBe('connect ECONNREFUSED postgres://[credentials]@db:5432/x');
    expect(redactLogText('redis://default:demo-only-redis@redis.internal:6379/0')).toBe(
      'redis://[credentials]@redis.internal:6379/0',
    );
  });

  it('masks secrets in query strings: OAuth codes, tokens and signed-URL parts', () => {
    expect(redactLogText('GET /api/auth/callback?code=abc.def&state=xyz&session_state=1')).toBe(
      'GET /api/auth/callback?code=[redacted]&state=[redacted]&session_state=1',
    );
    expect(
      redactLogText(
        'https://s3.example/b/k?X-Amz-Credential=AKIA%2F20261129&X-Amz-Signature=deadbeef&X-Amz-Expires=300',
      ),
    ).toBe(
      'https://s3.example/b/k?X-Amz-Credential=[redacted]&X-Amz-Signature=[redacted]&X-Amz-Expires=300',
    );
  });

  it('masks email addresses', () => {
    expect(redactLogText('550 5.1.1 <priya.raman@alder.example>: Recipient rejected')).toBe(
      '550 5.1.1 <[email]>: Recipient rejected',
    );
  });

  it('leaves ordinary text, ids and paths alone', () => {
    const text =
      'Job dead-lettered: incident 8c670997-b241-4217-b1b9-0f25fffe5ec1 at /api/v1/incidents (attempt 3)';
    expect(redactLogText(text)).toBe(text);
    expect(redactLogText('')).toBe('');
  });
});
