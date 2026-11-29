import { applyDecorators } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import { PROBLEM_TYPES } from '@safetyboard/shared';

export const PROBLEM_SCHEMA_NAME = 'ProblemDetails';

const DESCRIPTIONS: Readonly<Record<number, string>> = {
  400: 'The request is invalid (validation-error, malformed-request or bad-request).',
  401: `${PROBLEM_TYPES.unauthorized.title}: the bearer token is missing, invalid or expired. WWW-Authenticate gives the reason.`,
  403: `${PROBLEM_TYPES.forbidden.title}: the caller's roles do not grant this action.`,
  404: PROBLEM_TYPES['not-found'].title,
  409: `${PROBLEM_TYPES.conflict.title} (a stale \`version\`, a duplicate, or a row still in use), or ${PROBLEM_TYPES['invalid-transition'].title.toLowerCase()} (invalid-transition, with allowed_transitions).`,
  413: PROBLEM_TYPES['payload-too-large'].title,
  415: PROBLEM_TYPES['unsupported-media-type'].title,
  422: PROBLEM_TYPES['unprocessable-content'].title,
  429: `${PROBLEM_TYPES['rate-limited'].title}. Retry-After gives the wait in seconds.`,
  500: PROBLEM_TYPES['internal-error'].title,
  503: `${PROBLEM_TYPES['service-unavailable'].title}: a dependency (database, rate-limit store or token issuer) is unreachable.`,
};

/** Documents RFC 9457 error responses (`application/problem+json`) for the given statuses. */
export function ApiProblemResponses(...statuses: number[]): ClassDecorator & MethodDecorator {
  return applyDecorators(
    ...statuses.map((status) =>
      ApiResponse({
        status,
        description: DESCRIPTIONS[status] ?? 'Error',
        content: {
          'application/problem+json': {
            schema: { $ref: `#/components/schemas/${PROBLEM_SCHEMA_NAME}` },
          },
        },
      }),
    ),
  );
}
