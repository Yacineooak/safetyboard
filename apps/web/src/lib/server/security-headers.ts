/**
 * The web app's security headers (ADR-0011). The Content-Security-Policy is built per request in
 * proxy.ts with a fresh nonce; the static headers are set for every response in next.config.ts.
 */

/** The request header that carries the nonce to Server Components (`headers().get(...)`). */
export const NONCE_HEADER = 'x-nonce';

/** 128 random bits, base64: what a CSP nonce needs to be unguessable. */
export function createNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes));
}

export interface PolicyOptions {
  readonly nonce: string;
  /** `next dev`: React needs `eval` for its debugging aids, and styles are injected inline. */
  readonly development: boolean;
  /** Served over HTTPS: upgrade any stray http:// subresource. */
  readonly secure: boolean;
  /**
   * The identity provider's origin. Signing out is a form POST that the BFF redirects there,
   * and `form-action` also governs where a form submission may be redirected.
   */
  readonly identityProvider: string;
}

/**
 * A strict, nonce-based policy for pages. Scripts run only with this response's nonce, or when
 * a script that had it loads them (`'strict-dynamic'`): Next.js's own scripts, its inline
 * payloads and the theme script all carry it. Inline `style` attributes stay allowed
 * (`style-src-attr`), because React and the chart and motion libraries set them.
 */
export function contentSecurityPolicy(options: PolicyOptions): string {
  const nonce = `'nonce-${options.nonce}'`;
  const directives = [
    "default-src 'self'",
    `script-src 'self' ${nonce} 'strict-dynamic'${options.development ? " 'unsafe-eval'" : ''}`,
    // In development Next.js injects style elements without the nonce.
    options.development ? "style-src 'self' 'unsafe-inline'" : `style-src 'self' ${nonce}`,
    "style-src-attr 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    `form-action 'self' ${options.identityProvider}`,
    "frame-ancestors 'none'",
    ...(options.secure ? ['upgrade-insecure-requests'] : []),
  ];
  return directives.join('; ');
}

/** Two years, the preload list's minimum. */
export const HSTS = 'max-age=63072000; includeSubDomains';

/**
 * Headers for every response, pages, BFF routes and static assets alike. None depends on the
 * environment, so next.config.ts can set them at build time. HSTS is the exception: the proxy
 * adds it to pages over HTTPS only, and next.config.ts sends it on route handlers and static
 * assets, which the proxy never sees. Browsers ignore it on a plain-HTTP response (RFC 6797
 * §8.1), so sending it in local development changes nothing.
 */
export const STATIC_SECURITY_HEADERS: readonly { readonly key: string; readonly value: string }[] =
  [
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    // For browsers that predate `frame-ancestors`.
    { key: 'X-Frame-Options', value: 'DENY' },
    // Keycloak, object storage and every other site get no path or query from these pages.
    { key: 'Referrer-Policy', value: 'same-origin' },
    { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
    { key: 'Cross-Origin-Resource-Policy', value: 'same-origin' },
    {
      key: 'Permissions-Policy',
      value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()',
    },
  ];

/**
 * BFF routes answer JSON, redirects or event streams, and static assets are scripts, styles
 * and fonts: nothing to render, nothing to frame. (A policy on a script file does not govern
 * the page that loads it.)
 */
export const API_ROUTE_CSP = "default-src 'none'; base-uri 'none'; frame-ancestors 'none'";
