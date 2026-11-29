import path from 'node:path';

import type { NextConfig } from 'next';

import { API_ROUTE_CSP, STATIC_SECURITY_HEADERS } from './src/lib/server/security-headers';

const nextConfig: NextConfig = {
  // Self-contained server output for the container image (docker/web.Dockerfile).
  output: 'standalone',
  // Trace files from the monorepo root so workspace packages end up in the standalone output.
  outputFileTracingRoot: path.join(import.meta.dirname, '../..'),
  poweredByHeader: false,
  // Security headers for every response (ADR-0011). Pages get their nonce-based CSP and HSTS
  // from proxy.ts, per request. BFF routes and static assets get a policy that allows
  // nothing, so no response at all can be framed.
  headers: () =>
    Promise.resolve([
      { source: '/:path*', headers: [...STATIC_SECURITY_HEADERS] },
      {
        source: '/api/:path*',
        headers: [{ key: 'Content-Security-Policy', value: API_ROUTE_CSP }],
      },
      {
        source: '/_next/:path*',
        headers: [{ key: 'Content-Security-Policy', value: API_ROUTE_CSP }],
      },
    ]),
  reactStrictMode: true,
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    root: path.join(import.meta.dirname, '../..'),
    rules: {
      '*.css': {
        loaders: ['@tailwindcss/turbopack'],
        as: '*.css',
      },
    },
  },
};

export default nextConfig;
