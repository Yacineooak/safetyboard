import type { ProblemDetails } from '@safetyboard/shared';
import { describe, expect, it } from 'vitest';

import { ApiProblem, asProblem, fieldErrors, problemMessage, unwrap } from './problem';

const validation: ProblemDetails = {
  type: 'https://example.test/problems.md#validation-error',
  title: 'Request validation failed',
  status: 400,
  detail: '2 fields are invalid.',
  request_id: 'req-1',
  errors: [
    { detail: 'Too short', pointer: '/title', location: 'body' },
    { detail: 'Required', pointer: '/site_id', location: 'body' },
    { detail: 'Also wrong', pointer: '/title', location: 'body' },
  ],
};

describe('problems', () => {
  it('keeps a problem the API sent', () => {
    expect(asProblem(validation)).toEqual(validation);
  });

  it('turns anything else into a generic problem with the status', () => {
    expect(asProblem('<html>Bad gateway</html>', 502)).toMatchObject({ status: 502 });
    expect(asProblem(undefined)).toMatchObject({ status: 500, title: 'Something went wrong' });
    expect(asProblem(undefined, 200).status).toBe(500);
  });

  it('maps field errors by pointer, first message per field', () => {
    expect(fieldErrors(validation)).toEqual({ title: 'Too short', site_id: 'Required' });
    expect(fieldErrors({ ...validation, errors: undefined })).toEqual({});
  });

  it('says the detail, else the title', () => {
    expect(problemMessage(validation)).toBe('2 fields are invalid.');
    const { detail: _detail, ...untitled } = validation;
    expect(problemMessage(untitled)).toBe('Request validation failed');
  });

  it('unwraps data, and throws the problem for an error', () => {
    expect(unwrap({ data: { id: 1 }, response: new Response(null, { status: 200 }) })).toEqual({
      id: 1,
    });
    expect(() =>
      unwrap({ error: validation, response: new Response(null, { status: 400 }) }),
    ).toThrow(ApiProblem);
    try {
      unwrap({ error: undefined, response: new Response(null, { status: 503 }) });
    } catch (error) {
      expect((error as ApiProblem).problem.status).toBe(503);
    }
  });
});
