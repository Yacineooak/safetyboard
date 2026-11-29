import type { IncomingMessage, ServerResponse } from 'node:http';

import { redactLogText } from '@safetyboard/shared';
import { stdTimeFunctions } from 'pino';
import type { Options } from 'pino-http';

import type { AppConfig } from '../../config/env.js';
import { REQUEST_ID_HEADER, resolveRequestId } from '../http/request-id.js';

/** Path without the query string: queries can carry personal data or tokens. */
export function pathOf(url: string | undefined): string {
  if (url === undefined) return '';
  const end = url.indexOf('?');
  return end === -1 ? url : url.slice(0, end);
}

const HEALTH_PREFIX = '/api/v1/health/';

/**
 * Field names that must never appear in a log line, wherever they occur in a logged object
 * (one level deep): credentials, tokens and session material.
 */
export const REDACTED_KEYS = [
  'authorization',
  'cookie',
  'set-cookie',
  'password',
  'secret',
  'token',
  'access_token',
  'refresh_token',
  'id_token',
] as const;

/**
 * Error properties kept in a log line, besides the type, message, stack and cause. Anything
 * else an error carries is dropped: a failed query's text and parameters, a driver's detail
 * quoting the conflicting values, an SMTP envelope with recipients, request options with
 * headers. Those can hold personal data or secrets.
 */
const ERROR_FIELDS = ['code', 'errno', 'syscall', 'status', 'statusCode'] as const;

/** How deep `cause` chains (and aggregate errors) are followed. */
const MAX_ERROR_DEPTH = 3;

export type SerializedError = Record<string, unknown> & { readonly type: string };

/**
 * pino-http wraps a custom `err` serializer: it is handed pino's own serialization of the
 * error, which keeps the original under a non-enumerable `raw`. Serialize that original.
 */
function originalError(value: unknown): unknown {
  if (typeof value === 'object' && value !== null && !(value instanceof Error)) {
    const raw: unknown = (value as { readonly raw?: unknown }).raw;
    if (raw instanceof Error) return raw;
  }
  return value;
}

/**
 * The `err` serializer: an allowlist of fields, with the message and stack passed through
 * `redactLogText`, which masks tokens, credentials and email addresses.
 */
export function serializeError(value: unknown, depth = 0): SerializedError {
  const error = originalError(value);
  if (!(error instanceof Error)) return { type: typeof error };
  const fields = error as unknown as Record<string, unknown>;
  const serialized: Record<string, unknown> & { type: string } = {
    type: error.constructor.name || error.name,
    message: redactLogText(error.message),
  };
  if (error.stack !== undefined) serialized.stack = redactLogText(error.stack);
  for (const key of ERROR_FIELDS) {
    const value = fields[key];
    if (typeof value === 'number') serialized[key] = value;
    if (typeof value === 'string') serialized[key] = redactLogText(value);
  }
  if (depth < MAX_ERROR_DEPTH) {
    if (error.cause !== undefined) serialized.cause = serializeError(error.cause, depth + 1);
    if (error instanceof AggregateError) {
      serialized.errors = (error.errors as unknown[])
        .slice(0, 5)
        .map((inner) => serializeError(inner, depth + 1));
    }
  }
  return serialized;
}

/**
 * Structured JSON request logging. A request is logged as method, path, status, duration and
 * request id; headers, query strings and bodies are deliberately left out. `service` names the
 * process in every line: the API, or the worker that runs from the same image. Errors keep an
 * allowlist of fields, and every message is redacted (`redactLogText`).
 */
export function createPinoHttpOptions(config: AppConfig, service = 'safetyboard-api'): Options {
  return {
    level: config.log.level,
    base: { service },
    timestamp: stdTimeFunctions.isoTime,
    formatters: { level: (label) => ({ level: label }) },
    genReqId: (req: IncomingMessage) =>
      typeof req.id === 'string' ? req.id : resolveRequestId(req.headers[REQUEST_ID_HEADER]),
    // Bind only the request id to every log line written while handling a request (not the
    // whole request), under the same key the problem responses use.
    quietReqLogger: true,
    customAttributeKeys: { reqId: 'request_id', responseTime: 'duration_ms' },
    serializers: {
      req: (req: IncomingMessage) => ({ method: req.method, path: pathOf(req.url) }),
      res: (res: ServerResponse) => ({ status: res.statusCode }),
      err: serializeError,
    },
    // The safety net for free text: messages often interpolate an error's message.
    hooks: {
      logMethod(args, method) {
        const redacted = args.map((arg: unknown) =>
          typeof arg === 'string' ? redactLogText(arg) : arg,
        ) as typeof args;
        method.apply(this, redacted);
      },
    },
    redact: {
      paths: REDACTED_KEYS.flatMap((key) => [`["${key}"]`, `*["${key}"]`]),
      censor: '[redacted]',
    },
    customLogLevel: (_req, res, error) => {
      if (error !== undefined || res.statusCode >= 500) return 'error';
      if (res.statusCode >= 400) return 'warn';
      return 'info';
    },
    // Container healthchecks hit these every few seconds; they would drown real traffic.
    autoLogging: { ignore: (req) => pathOf(req.url).startsWith(HEALTH_PREFIX) },
    ...(config.log.pretty
      ? { transport: { target: 'pino-pretty', options: { singleLine: true } } }
      : {}),
  };
}
