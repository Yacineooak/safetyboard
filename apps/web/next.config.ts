import path from 'node:path';

import type { NextConfig } from 'next';

import { API_ROUTE_CSP, HSTS, STATIC_SECURITY_HEADERS } from './src/lib/server/security-headers';

/** Headers for responses the proxy never sees: route handlers and static assets. */
const OUTSIDE_PROXY_HEADERS = [
  { key: 'Content-Security-Policy', value: API_ROUTE_CSP },
  { key: 'Strict-Transport-Security', value: HSTS },
];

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
      { source: '/api/:path*', headers: OUTSIDE_PROXY_HEADERS },
      { source: '/_next/:path*', headers: OUTSIDE_PROXY_HEADERS },
    ]),
  experimental: {
    // Next.js buffers the body of every request the proxy sees, before the proxy runs. The
    // proxy sees pages only, and no page accepts a body (there are no server actions), so a
    // body sent to a page is cut short here rather than held in memory. Uploads go to the
    // BFF under /api/v1, which the proxy never matches.
    proxyClientMaxBodySize: '16kb',
  },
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
