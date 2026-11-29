import { randomUUID } from 'node:crypto';

import {
  PROBLEM_TYPES,
  problemTypeUri,
  type ProblemDetails,
  type ProblemSlug,
} from '@safetyboard/shared';

/**
 * An RFC 9457 problem from the BFF itself, shaped exactly like the API's, so the browser
 * client handles one error format whichever side answered.
 */
export function problemResponse(
  slug: ProblemSlug,
  detail: string,
  init: { readonly requestId?: string; readonly headers?: Record<string, string> } = {},
): Response {
  const { status, title } = PROBLEM_TYPES[slug];
  const requestId = init.requestId ?? randomUUID();
  const body: ProblemDetails = {
    type: problemTypeUri(slug),
    title,
    status,
    detail,
    request_id: requestId,
  };
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/problem+json',
      'cache-control': 'no-store',
      'x-request-id': requestId,
      ...init.headers,
    },
  });
}
