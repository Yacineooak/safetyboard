// @vitest-environment node
import { describe, expect, it } from 'vitest';

import nextConfig from '../next.config';
import { API_ROUTE_CSP, HSTS } from './lib/server/security-headers';

describe('next.config', () => {
  it('keeps what the proxy may buffer small: no page accepts a body', () => {
    expect(nextConfig.experimental?.proxyClientMaxBodySize).toBe('16kb');
  });

  it('secures the responses the proxy never sees: route handlers and static assets', async () => {
    const rules = (await nextConfig.headers?.()) ?? [];
    for (const source of ['/api/:path*', '/_next/:path*']) {
      const headers = Object.fromEntries(
        (rules.find((rule) => rule.source === source)?.headers ?? []).map(({ key, value }) => [
          key,
          value,
        ]),
      );
      expect(headers, source).toEqual({
        'Content-Security-Policy': API_ROUTE_CSP,
        'Strict-Transport-Security': HSTS,
      });
    }
  });
});
