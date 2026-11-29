// @vitest-environment node
import { describe, expect, it } from 'vitest';

import {
  API_ROUTE_CSP,
  contentSecurityPolicy,
  createNonce,
  HSTS,
  STATIC_SECURITY_HEADERS,
} from './security-headers';

const directives = (policy: string) =>
  new Map(
    policy.split('; ').map((directive) => {
      const [name = '', ...values] = directive.split(' ');
      return [name, values] as const;
    }),
  );

const production = {
  nonce: 'bm9uY2UtdmFsdWU=',
  development: false,
  secure: false,
  identityProvider: 'http://localhost:8080',
};

describe('createNonce', () => {
  it('returns 128 random bits in base64, different every time', () => {
    const nonces = new Set(Array.from({ length: 200 }, createNonce));
    expect(nonces.size).toBe(200);
    for (const nonce of nonces) expect(nonce).toMatch(/^[A-Za-z0-9+/]{22}==$/);
  });
});

describe('contentSecurityPolicy', () => {
  it('lets scripts run only with the nonce, and what they load', () => {
    const script = directives(contentSecurityPolicy(production)).get('script-src');
    expect(script).toEqual(["'self'", "'nonce-bm9uY2UtdmFsdWU='", "'strict-dynamic'"]);
  });

  it('allows style elements with the nonce, and inline style attributes', () => {
    const policy = directives(contentSecurityPolicy(production));
    expect(policy.get('style-src')).toEqual(["'self'", "'nonce-bm9uY2UtdmFsdWU='"]);
    expect(policy.get('style-src-attr')).toEqual(["'unsafe-inline'"]);
  });

  it('forbids plugins, base rewrites and framing, and keeps everything else same-origin', () => {
    const policy = directives(contentSecurityPolicy(production));
    expect(policy.get('default-src')).toEqual(["'self'"]);
    expect(policy.get('object-src')).toEqual(["'none'"]);
    expect(policy.get('base-uri')).toEqual(["'none'"]);
    expect(policy.get('frame-ancestors')).toEqual(["'none'"]);
    expect(policy.get('connect-src')).toEqual(["'self'"]);
    expect(policy.get('img-src')).toEqual(["'self'", 'data:', 'blob:']);
  });

  it('lets forms submit to this app, redirected to the identity provider at most', () => {
    expect(directives(contentSecurityPolicy(production)).get('form-action')).toEqual([
      "'self'",
      'http://localhost:8080',
    ]);
  });

  it('upgrades insecure requests over HTTPS only', () => {
    expect(contentSecurityPolicy(production)).not.toContain('upgrade-insecure-requests');
    expect(contentSecurityPolicy({ ...production, secure: true })).toMatch(
      /; upgrade-insecure-requests$/,
    );
  });

  it('relaxes eval and inline styles for next dev only', () => {
    const dev = directives(contentSecurityPolicy({ ...production, development: true }));
    expect(dev.get('script-src')).toContain("'unsafe-eval'");
    expect(dev.get('style-src')).toEqual(["'self'", "'unsafe-inline'"]);
    expect(contentSecurityPolicy(production)).not.toContain('unsafe-eval');
  });
});

describe('static headers', () => {
  it('cover sniffing, framing, referrers, cross-origin isolation and device features', () => {
    expect(
      Object.fromEntries(STATIC_SECURITY_HEADERS.map(({ key, value }) => [key, value])),
    ).toEqual({
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'same-origin',
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Permissions-Policy':
        'camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()',
    });
  });

  it('give BFF routes a policy that allows nothing, and HSTS two years', () => {
    expect(directives(API_ROUTE_CSP).get('default-src')).toEqual(["'none'"]);
    expect(directives(API_ROUTE_CSP).get('frame-ancestors')).toEqual(["'none'"]);
    expect(HSTS).toBe('max-age=63072000; includeSubDomains');
  });
});
