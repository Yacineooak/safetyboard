import { describe, expect, it } from 'vitest';

import {
  PROBLEM_TYPE_BASE_URI,
  PROBLEM_TYPES,
  problemDetailsSchema,
  problemTypeUri,
  type ProblemSlug,
} from './problem-details.js';

describe('problem types', () => {
  it('builds stable, documented type URIs', () => {
    expect(problemTypeUri('validation-error')).toBe(`${PROBLEM_TYPE_BASE_URI}validation-error`);
  });

  it('uses only HTTP error statuses', () => {
    for (const { status } of Object.values(PROBLEM_TYPES)) {
      expect(status).toBeGreaterThanOrEqual(400);
      expect(status).toBeLessThan(600);
    }
  });

  it('gives every type a distinct title', () => {
    const titles = Object.values(PROBLEM_TYPES).map((t) => t.title);
    expect(new Set(titles).size).toBe(titles.length);
  });
});

describe('problemDetailsSchema', () => {
  const slug: ProblemSlug = 'validation-error';
  const valid = {
    type: problemTypeUri(slug),
    title: PROBLEM_TYPES[slug].title,
    status: 400,
    detail: 'The request did not pass validation.',
    instance: '/api/v1/sites',
    request_id: 'f0b9a3f4-5c3e-4a53-9a43-2f6f3c4a0c11',
    errors: [{ detail: 'Required', pointer: '#/name', location: 'body' }],
  };

  it('accepts a complete problem document', () => {
    expect(problemDetailsSchema.parse(valid)).toEqual(valid);
  });

  it('requires a request id so every error can be traced in the logs', () => {
    const { request_id: _omitted, ...withoutRequestId } = valid;
    expect(problemDetailsSchema.safeParse(withoutRequestId).success).toBe(false);
  });

  it('rejects non-error statuses', () => {
    expect(problemDetailsSchema.safeParse({ ...valid, status: 200 }).success).toBe(false);
  });

  it('rejects unknown error locations', () => {
    const errors = [{ detail: 'x', pointer: '#/a', location: 'cookie' }];
    expect(problemDetailsSchema.safeParse({ ...valid, errors }).success).toBe(false);
  });
});
