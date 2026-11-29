import { HttpException } from '@nestjs/common';
import { PROBLEM_TYPES, type ProblemDetails, type ProblemSlug } from '@safetyboard/shared';

export type ProblemExtensions = Partial<
  Pick<ProblemDetails, 'errors' | 'checks' | 'allowed_transitions'>
>;

/**
 * An error that maps one-to-one onto an RFC 9457 problem type. Throw it from application code;
 * the global filter turns it into an `application/problem+json` response.
 */
export class ProblemException extends HttpException {
  constructor(
    readonly slug: ProblemSlug,
    readonly detail?: string,
    readonly extensions: ProblemExtensions = {},
    options?: { cause?: unknown },
  ) {
    super(detail ?? PROBLEM_TYPES[slug].title, PROBLEM_TYPES[slug].status, options);
  }
}
