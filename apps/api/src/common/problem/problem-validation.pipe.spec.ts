import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { ProblemException } from './problem.exception.js';
import {
  ProblemValidationPipe,
  toJsonPointer,
  validationProblem,
} from './problem-validation.pipe.js';

describe('toJsonPointer', () => {
  it.each([
    [[], '#'],
    [['name'], '#/name'],
    [['items', 0, 'title'], '#/items/0/title'],
    [[{ key: 'nested' }, { key: 1 }], '#/nested/1'],
    // RFC 6901: "~" and "/" inside a key are escaped as ~0 and ~1.
    [['a/b', 'c~d'], '#/a~1b/c~0d'],
  ])('maps %j to %s', (path, pointer) => {
    expect(toJsonPointer(path)).toBe(pointer);
  });

  it('treats an absent path as the whole document', () => {
    expect(toJsonPointer(undefined)).toBe('#');
  });
});

describe('validationProblem', () => {
  it('builds a validation-error problem with one entry per issue', () => {
    const problem = validationProblem(
      [
        { message: 'Required', path: ['name'] },
        { message: 'Too small', path: ['size'] },
      ],
      'body',
    );
    expect(problem).toBeInstanceOf(ProblemException);
    expect(problem.getStatus()).toBe(400);
    expect(problem.slug).toBe('validation-error');
    expect(problem.extensions.errors).toEqual([
      { detail: 'Required', pointer: '#/name', location: 'body' },
      { detail: 'Too small', pointer: '#/size', location: 'body' },
    ]);
  });
});

describe('ProblemValidationPipe', () => {
  const pipe = new ProblemValidationPipe();
  const schema = z.strictObject({ n: z.coerce.number() });

  it('returns the parsed value when the schema accepts the input', async () => {
    await expect(pipe.transform({ n: '3' }, { type: 'query', schema })).resolves.toEqual({ n: 3 });
  });

  it('passes through arguments without a schema', async () => {
    const value = { anything: true };
    await expect(pipe.transform(value, { type: 'body' })).resolves.toBe(value);
  });

  it('records where the failing argument came from', async () => {
    const failure = pipe.transform({ n: 'x' }, { type: 'param', schema });
    await expect(failure).rejects.toMatchObject({
      slug: 'validation-error',
      extensions: { errors: [expect.objectContaining({ location: 'path', pointer: '#/n' })] },
    });
  });

  it('rethrows errors that are not schema failures', async () => {
    const exploding = {
      '~standard': {
        version: 1 as const,
        vendor: 'test',
        validate: () => {
          throw new Error('boom');
        },
      },
    };
    await expect(pipe.transform({}, { type: 'body', schema: exploding })).rejects.toThrow('boom');
  });
});
