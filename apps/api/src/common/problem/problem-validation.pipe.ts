import { type ArgumentMetadata, Injectable, StandardSchemaValidationPipe } from '@nestjs/common';
import type { ProblemFieldError } from '@safetyboard/shared';
import type { StandardSchemaV1 } from '@standard-schema/spec';

import { ProblemException } from './problem.exception.js';

/** Carries schema issues out of the base pipe so they can be paired with the request part. */
class SchemaIssues {
  constructor(readonly issues: readonly StandardSchemaV1.Issue[]) {}
}

const LOCATIONS: Partial<Record<ArgumentMetadata['type'], ProblemFieldError['location']>> = {
  body: 'body',
  query: 'query',
  param: 'path',
};

/** RFC 6901 JSON Pointer, as a URI fragment (`#/items/0/name`). */
export function toJsonPointer(path: StandardSchemaV1.Issue['path']): string {
  const segments = (path ?? []).map((segment) => {
    const key = typeof segment === 'object' ? segment.key : segment;
    return String(key).replace(/~/g, '~0').replace(/\//g, '~1');
  });
  return `#${segments.map((segment) => `/${segment}`).join('')}`;
}

export function validationProblem(
  issues: readonly StandardSchemaV1.Issue[],
  location: ProblemFieldError['location'],
): ProblemException {
  const errors = issues.map((issue) => ({
    detail: issue.message,
    pointer: toJsonPointer(issue.path),
    location,
  }));
  return new ProblemException(
    'validation-error',
    'The request did not pass validation. See errors for each failed field.',
    { errors },
  );
}

/**
 * Validates every handler argument that declares a Standard Schema (`@Body({ schema })`,
 * `@Query({ schema })`, ...). Failures become `validation-error` problems listing each field.
 */
@Injectable()
export class ProblemValidationPipe extends StandardSchemaValidationPipe {
  constructor() {
    super({ exceptionFactory: (issues) => new SchemaIssues(issues) });
  }

  override async transform<T = unknown>(value: T, metadata: ArgumentMetadata): Promise<T> {
    try {
      return await super.transform(value, metadata);
    } catch (error) {
      if (error instanceof SchemaIssues) {
        throw validationProblem(error.issues, LOCATIONS[metadata.type] ?? 'body');
      }
      throw error;
    }
  }
}
