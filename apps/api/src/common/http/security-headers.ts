import type { NextFunction, Request, Response } from 'express';

/** The interactive OpenAPI page (Swagger UI) and its assets. */
export const DOCS_PATH = '/api/docs';

/**
 * The API answers JSON (and CSV redirects), never a document to render, so its policy allows
 * nothing: a response that a browser is tricked into rendering can run no script, load
 * nothing, and cannot be framed.
 */
export const API_CSP =
  "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

/**
 * Swagger UI loads its own scripts and styles and fetches the OpenAPI document, all from this
 * origin. Its page has inline `<style>` blocks and `data:` icons, so those are allowed there
 * (styles, not scripts).
 */
export const DOCS_CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

/** Headers on every API response, besides the Content-Security-Policy. */
export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'X-Content-Type-Options': 'nosniff',
  // For browsers that predate `frame-ancestors`.
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  // Responses carry tenant data: no browser or shared cache may keep them. Routes that can be
  // cached say so themselves.
  'Cache-Control': 'no-store',
};

/**
 * Sets the security headers before any route runs, so error responses (404, 401, problem
 * documents) carry them too. Handlers may still override `Cache-Control`.
 */
export function securityHeadersMiddleware(req: Request, res: Response, next: NextFunction): void {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
  const docs = req.path === DOCS_PATH || req.path.startsWith(`${DOCS_PATH}/`);
  res.setHeader('Content-Security-Policy', docs ? DOCS_CSP : API_CSP);
  next();
}
