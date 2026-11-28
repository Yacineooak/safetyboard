import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

// pino-http types `IncomingMessage#id`, which this module reads and writes.
import type {} from 'pino-http';

export const REQUEST_ID_HEADER = 'x-request-id';

// Accept caller-supplied ids (for example from the web BFF) only if they are short and use a
// safe character set, so they cannot inject content into logs or response headers.
const SAFE_REQUEST_ID = /^[A-Za-z0-9._-]{1,128}$/;

export function resolveRequestId(incoming: string | string[] | undefined): string {
  const candidate = Array.isArray(incoming) ? incoming[0] : incoming;
  return candidate !== undefined && SAFE_REQUEST_ID.test(candidate) ? candidate : randomUUID();
}

/** Reads the request id recorded on the request, falling back to the response header. */
export function requestIdOf(req: IncomingMessage, res?: ServerResponse): string {
  if (typeof req.id === 'string') return req.id;
  const header = res?.getHeader(REQUEST_ID_HEADER);
  return typeof header === 'string' ? header : resolveRequestId(undefined);
}

/**
 * First middleware in the chain (before body parsing), so even requests rejected by the body
 * parser carry an id in their logs and problem responses.
 */
export function requestIdMiddleware(
  req: IncomingMessage,
  res: ServerResponse,
  next: () => void,
): void {
  const id = resolveRequestId(req.headers[REQUEST_ID_HEADER]);
  req.id = id;
  res.setHeader(REQUEST_ID_HEADER, id);
  next();
}
