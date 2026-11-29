import type { IncomingMessage, ServerResponse } from 'node:http';

import { stdSerializers, stdTimeFunctions } from 'pino';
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
 * Structured JSON request logging. A request is logged as method, path, status, duration and
 * request id; headers, query strings and bodies are deliberately left out. `service` names the
 * process in every line: the API, or the worker that runs from the same image.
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
      err: stdSerializers.err,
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
