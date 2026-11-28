import { STATUS_CODES } from 'node:http';

import { HttpException } from '@nestjs/common';
import {
  PROBLEM_TYPES,
  problemTypeUri,
  type ProblemDetails,
  type ProblemSlug,
} from '@safetyboard/shared';

import { ProblemException } from './problem.exception.js';

/** Problem type used for an `HttpException` thrown by Nest or a library, by status code. */
const SLUG_BY_STATUS: Readonly<Record<number, ProblemSlug>> = {
  400: 'bad-request',
  401: 'unauthorized',
  403: 'forbidden',
  404: 'not-found',
  405: 'method-not-allowed',
  409: 'conflict',
  413: 'payload-too-large',
  415: 'unsupported-media-type',
  422: 'unprocessable-content',
  429: 'rate-limited',
  500: 'internal-error',
  503: 'service-unavailable',
};

/** Client-safe default explanations; framework messages are never forwarded verbatim. */
const DEFAULT_DETAIL: Readonly<Partial<Record<ProblemSlug, string>>> = {
  'bad-request': 'The request could not be processed.',
  'malformed-request': 'The request body is not valid JSON.',
  unauthorized: 'This resource requires authentication.',
  forbidden: 'You are not allowed to perform this action.',
  'not-found': 'The requested resource does not exist.',
  'method-not-allowed': 'This method is not supported for the resource.',
  'payload-too-large': 'The request body exceeds the allowed size.',
  'unsupported-media-type': 'The request body uses an unsupported encoding or media type.',
  'rate-limited': 'Too many requests. Retry after the number of seconds in Retry-After.',
  'internal-error': 'An unexpected error occurred. Quote the request id when reporting it.',
  'service-unavailable': 'The service is temporarily unavailable.',
};

const BODY_PARSER_SLUG: Readonly<Record<string, ProblemSlug>> = {
  'entity.parse.failed': 'malformed-request',
  'entity.too.large': 'payload-too-large',
  'encoding.unsupported': 'unsupported-media-type',
  'charset.unsupported': 'unsupported-media-type',
};

/**
 * Nest's Express adapter wraps body-parser failures in an `HttpException` whose `cause` is the
 * original error; its machine-readable `type` tells malformed JSON apart from other 400s.
 */
function bodyParserSlug(cause: unknown): ProblemSlug | undefined {
  if (!(cause instanceof Error)) return undefined;
  const type = (cause as { type?: unknown }).type;
  return typeof type === 'string' ? BODY_PARSER_SLUG[type] : undefined;
}

/** Terminus reports failed health checks as a 503 whose body carries per-check details. */
function healthCheckDetails(response: unknown): Record<string, unknown> | undefined {
  if (typeof response !== 'object' || response === null) return undefined;
  const { status, details } = response as { status?: unknown; details?: unknown };
  if ((status === 'error' || status === 'shutting_down') && typeof details === 'object') {
    return details as Record<string, unknown>;
  }
  return undefined;
}

function fromSlug(
  slug: ProblemSlug,
  context: { instance: string; requestId: string },
  detail?: string,
): ProblemDetails {
  const { status, title } = PROBLEM_TYPES[slug];
  const resolvedDetail = detail ?? DEFAULT_DETAIL[slug];
  return {
    type: problemTypeUri(slug),
    title,
    status,
    ...(resolvedDetail === undefined ? {} : { detail: resolvedDetail }),
    instance: context.instance,
    request_id: context.requestId,
  };
}

/**
 * Maps anything thrown while handling a request to an RFC 9457 problem document. Unknown
 * errors become a generic 500: their messages and stacks go to the logs, never to the client.
 */
export function toProblem(
  error: unknown,
  context: { instance: string; requestId: string },
): ProblemDetails {
  if (error instanceof ProblemException) {
    return { ...fromSlug(error.slug, context, error.detail), ...error.extensions };
  }

  if (error instanceof HttpException) {
    const parserSlug = bodyParserSlug(error.cause);
    if (parserSlug !== undefined) return fromSlug(parserSlug, context);

    const status = error.getStatus();
    const checks = status === 503 ? healthCheckDetails(error.getResponse()) : undefined;
    const slug = SLUG_BY_STATUS[status];
    if (slug !== undefined) {
      return { ...fromSlug(slug, context), ...(checks ? { checks } : {}) };
    }
    return {
      type: 'about:blank',
      title: STATUS_CODES[status] ?? 'Error',
      status,
      instance: context.instance,
      request_id: context.requestId,
    };
  }

  return fromSlug('internal-error', context);
}
