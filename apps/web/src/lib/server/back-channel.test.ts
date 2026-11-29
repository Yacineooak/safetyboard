import { describe, expect, it } from 'vitest';

import { backChannelUrl } from './back-channel';

const ISSUER = 'http://localhost:8080';
const INTERNAL = 'http://keycloak:8080';

describe('backChannelUrl', () => {
  it("moves the issuer's URLs to the internal origin, keeping path and query", () => {
    expect(
      backChannelUrl(
        'http://localhost:8080/realms/safetyboard/.well-known/openid-configuration?x=1',
        ISSUER,
        INTERNAL,
      ),
    ).toBe('http://keycloak:8080/realms/safetyboard/.well-known/openid-configuration?x=1');
  });

  it('can change the scheme too', () => {
    expect(backChannelUrl('https://id.example/realms/a', 'https://id.example', INTERNAL)).toBe(
      'http://keycloak:8080/realms/a',
    );
  });

  it('leaves other origins, and everything when no internal origin is set', () => {
    const elsewhere = 'http://keycloak:8080/realms/safetyboard/protocol/openid-connect/token';
    expect(backChannelUrl(elsewhere, ISSUER, INTERNAL)).toBe(elsewhere);
    expect(backChannelUrl('http://localhost:8081/x', ISSUER, INTERNAL)).toBe(
      'http://localhost:8081/x',
    );
    expect(backChannelUrl('http://localhost:8080/x', ISSUER, undefined)).toBe(
      'http://localhost:8080/x',
    );
  });
});
