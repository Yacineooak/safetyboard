import {
  Body,
  ConflictException,
  Controller,
  Get,
  Module,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { problemDetailsSchema, problemTypeUri } from '@safetyboard/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';

import { Public } from '../src/auth/access-policy.js';
import { ProblemException } from '../src/common/problem/problem.exception.js';
import { createTestApp } from './support/test-app.js';

const createWidgetSchema = z.strictObject({
  name: z.string().min(3),
  size: z.number().int().positive(),
  tags: z.array(z.string().max(5)).optional(),
});
const listQuerySchema = z.strictObject({ limit: z.coerce.number().int().max(100) });
const idParamSchema = z.uuid();

@Public()
@Controller('test-problems')
class ProblemTestController {
  @Post('widgets')
  create(@Body({ schema: createWidgetSchema }) body: z.infer<typeof createWidgetSchema>) {
    return body;
  }

  @Get('widgets')
  list(@Query({ schema: listQuerySchema }) query: z.infer<typeof listQuerySchema>) {
    return query;
  }

  @Get('widgets/:id')
  one(@Param('id', { schema: idParamSchema }) id: string) {
    return { id };
  }

  @Get('conflict')
  conflict(): never {
    throw new ConflictException('Version 3 is stale; internal detail that must not leak');
  }

  @Get('teapot')
  teapot(): never {
    throw new ProblemException('unprocessable-content', 'The incident is already closed.');
  }

  @Get('crash')
  crash(): never {
    throw new Error('connection string postgres://admin:secret@db leaked into a message');
  }
}

@Module({ controllers: [ProblemTestController] })
class ProblemTestModule {}

describe('problem details (RFC 9457)', () => {
  let app: NestExpressApplication;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createTestApp({ imports: [ProblemTestModule], env: { BODY_LIMIT: '1kb' } });
  });

  afterAll(async () => {
    await app.close();
  });

  function expectProblem(
    response: request.Response,
    slug: Parameters<typeof problemTypeUri>[0],
    status: number,
  ): z.infer<typeof problemDetailsSchema> {
    expect(response.status).toBe(status);
    expect(response.headers['content-type']).toMatch(/^application\/problem\+json/);
    const problem = problemDetailsSchema.parse(response.body);
    expect(problem.type).toBe(problemTypeUri(slug));
    expect(problem.status).toBe(status);
    expect(problem.request_id).toBe(response.headers['x-request-id']);
    return problem;
  }

  describe('validation', () => {
    it('reports every invalid body field with a JSON pointer', async () => {
      const response = await http()
        .post('/api/v1/test-problems/widgets')
        .send({ name: 'ab', size: -1, tags: ['ok', 'too-long'] });

      const problem = expectProblem(response, 'validation-error', 400);
      expect(problem.errors).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ pointer: '#/name', location: 'body' }),
          expect.objectContaining({ pointer: '#/size', location: 'body' }),
          expect.objectContaining({ pointer: '#/tags/1', location: 'body' }),
        ]),
      );
      expect(problem.errors).toHaveLength(3);
    });

    it('rejects unknown properties instead of silently dropping them', async () => {
      const response = await http()
        .post('/api/v1/test-problems/widgets')
        .send({ name: 'valid', size: 2, tenant_id: 'someone-else' });

      const problem = expectProblem(response, 'validation-error', 400);
      expect(problem.errors?.[0]?.detail).toMatch(/tenant_id/);
    });

    it('rejects a missing body', async () => {
      const response = await http().post('/api/v1/test-problems/widgets');
      expectProblem(response, 'validation-error', 400);
    });

    it('accepts a valid body and returns the parsed value', async () => {
      const body = { name: 'valid', size: 2 };
      const response = await http().post('/api/v1/test-problems/widgets').send(body).expect(201);
      expect(response.body).toEqual(body);
    });

    it('locates query and path parameter errors', async () => {
      const query = await http().get('/api/v1/test-problems/widgets?limit=1000');
      expect(expectProblem(query, 'validation-error', 400).errors).toEqual([
        expect.objectContaining({ pointer: '#/limit', location: 'query' }),
      ]);

      const path = await http().get('/api/v1/test-problems/widgets/not-a-uuid');
      expect(expectProblem(path, 'validation-error', 400).errors).toEqual([
        expect.objectContaining({ pointer: '#', location: 'path' }),
      ]);
    });

    it('coerces query parameters according to the schema', async () => {
      const response = await http().get('/api/v1/test-problems/widgets?limit=25').expect(200);
      expect(response.body).toEqual({ limit: 25 });
    });
  });

  describe('request body parsing', () => {
    it('turns malformed JSON into malformed-request', async () => {
      const response = await http()
        .post('/api/v1/test-problems/widgets')
        .set('Content-Type', 'application/json')
        .send('{"name": "unterminated');
      expectProblem(response, 'malformed-request', 400);
    });

    it('turns an oversized body into payload-too-large', async () => {
      const response = await http()
        .post('/api/v1/test-problems/widgets')
        .send({ name: 'x'.repeat(2048), size: 1 });
      expectProblem(response, 'payload-too-large', 413);
    });
  });

  describe('framework and application errors', () => {
    it('maps unknown routes to not-found with the path as instance', async () => {
      const response = await http().get('/api/v1/does-not-exist?token=abc');
      const problem = expectProblem(response, 'not-found', 404);
      expect(problem.instance).toBe('/api/v1/does-not-exist');
    });

    it('maps Nest HTTP exceptions by status without forwarding their message', async () => {
      const response = await http().get('/api/v1/test-problems/conflict');
      const problem = expectProblem(response, 'conflict', 409);
      expect(JSON.stringify(problem)).not.toContain('internal detail');
    });

    it('keeps the detail of an explicit ProblemException', async () => {
      const response = await http().get('/api/v1/test-problems/teapot');
      expect(expectProblem(response, 'unprocessable-content', 422).detail).toBe(
        'The incident is already closed.',
      );
    });

    it('hides unexpected errors behind a generic internal-error', async () => {
      const response = await http().get('/api/v1/test-problems/crash');
      const problem = expectProblem(response, 'internal-error', 500);
      expect(JSON.stringify(response.body)).not.toMatch(/secret|postgres|stack/i);
      expect(problem.detail).toMatch(/request id/);
    });
  });

  describe('request ids', () => {
    it('echoes a safe caller-supplied id in the header and the problem', async () => {
      const response = await http()
        .get('/api/v1/does-not-exist')
        .set('X-Request-Id', 'bff-trace-42');
      expect(response.headers['x-request-id']).toBe('bff-trace-42');
      expect(expectProblem(response, 'not-found', 404).request_id).toBe('bff-trace-42');
    });

    it('replaces an unsafe caller-supplied id', async () => {
      const response = await http().get('/api/v1/health/live').set('X-Request-Id', 'x" injected=1');
      expect(response.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    });
  });
});
