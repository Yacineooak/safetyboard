import { problemDetailsSchema, type ProblemDetails } from '@safetyboard/shared';

/**
 * Reads an error the API (or the BFF) returned. Both answer with RFC 9457 problem details;
 * anything else (a network failure, a proxy page) becomes a generic problem, so the UI always
 * has a sentence to show.
 */
export function asProblem(error: unknown, status?: number): ProblemDetails {
  const parsed = problemDetailsSchema.safeParse(error);
  if (parsed.success) return parsed.data;
  return {
    type: 'about:blank',
    title: 'Something went wrong',
    status: status !== undefined && status >= 400 && status <= 599 ? status : 500,
    detail: 'The request could not be completed. Check your connection and try again.',
    request_id: 'unknown',
  };
}

/** One message per form field, from the problem's JSON Pointers (`/title` → `title`). */
export function fieldErrors(problem: ProblemDetails): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const error of problem.errors ?? []) {
    const field = error.pointer.replace(/^\//, '').split('/')[0] ?? '';
    if (field !== '' && !(field in errors)) errors[field] = error.detail;
  }
  return errors;
}

/** The sentence to show for a problem: its detail, else its title. */
export function problemMessage(problem: ProblemDetails): string {
  return problem.detail ?? problem.title;
}

/** Thrown by client calls, carrying the problem for the error UI. */
export class ApiProblem extends Error {
  constructor(readonly problem: ProblemDetails) {
    super(problemMessage(problem));
    this.name = 'ApiProblem';
  }
}

/**
 * Unwraps an openapi-fetch result: the data, or an `ApiProblem` thrown for the caller's error
 * handling (toasts, form errors, rollback).
 */
export function unwrap<T>(result: {
  readonly data?: T;
  readonly error?: unknown;
  readonly response: Response;
}): T {
  if (result.error !== undefined || !result.response.ok) {
    throw new ApiProblem(asProblem(result.error, result.response.status));
  }
  return result.data as T;
}
