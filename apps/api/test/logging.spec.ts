import {
  Controller,
  Get,
  Logger,
  Module,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor, type NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { Public } from '../src/auth/access-policy.js';
import { createPinoHttpOptions, serializeError } from '../src/common/logging/logger.options.js';
import type { AppConfig } from '../src/config/env.js';
import { createTestApp } from './support/test-app.js';

// Synthetic, token-shaped values: never real credentials.
const JWT =
  'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJkZW1vIn0.c2lnbmF0dXJlLXZhbHVlLWZvci10ZXN0';
const EMAIL = 'priya.raman@alder.example';
const FILE_NAME = 'Confidential-merger-plan.pdf';

/** An error shaped like a failed query: its extra fields quote the data. */
function leakyError(): Error {
  return Object.assign(
    new Error(`insert failed for ${EMAIL} via postgres://app:demo-only-pw@db:5432/x`),
    {
      code: '23505',
      query: 'INSERT INTO incidents (title) VALUES ($1)',
      parameters: ['Secret incident title'],
      detail: `Key (email)=(${EMAIL}) already exists.`,
      cause: new Error(`token was Bearer ${JWT}`),
    },
  );
}

@Public()
@Controller('test-logging')
class LoggedController {
  private readonly logger = new Logger('LoggedController');

  @Get()
  ok() {
    return { ok: true };
  }

  @Get('fail')
  fail() {
    throw leakyError();
  }

  @Get('warn')
  warn() {
    this.logger.warn(`Could not reach redis://default:demo-only-redis@redis:6379 for ${EMAIL}`);
    return { ok: true };
  }

  @Post('upload')
  @UseInterceptors(FileInterceptor('file'))
  upload(@UploadedFile() file: { size: number } | undefined) {
    return { size: file?.size ?? 0 };
  }
}

@Module({ controllers: [LoggedController] })
class LoggedModule {}

/** pino writes asynchronously; wait until a matching line arrives. */
async function waitFor(
  logs: Record<string, unknown>[],
  matches: (entry: Record<string, unknown>) => boolean,
): Promise<Record<string, unknown>> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const line = logs.find(matches);
    if (line) return line;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('no matching log line');
}

/** The error line the problem filter writes for a failed request. */
function errorLineFor(logs: Record<string, unknown>[], requestId: string) {
  return waitFor(logs, (entry) => entry.request_id === requestId && 'err' in entry);
}

/** pino writes asynchronously; wait until the request's completion line arrives. */
async function lineFor(
  logs: Record<string, unknown>[],
  requestId: string,
): Promise<Record<string, unknown>> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const line = logs.find((entry) => entry.request_id === requestId && 'res' in entry);
    if (line) return line;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`no completed-request log line for ${requestId}`);
}

describe('structured request logging', () => {
  const logs: Record<string, unknown>[] = [];
  let app: NestExpressApplication;

  beforeAll(async () => {
    app = await createTestApp({ imports: [LoggedModule], logs });
  });

  beforeEach(() => {
    logs.length = 0;
  });

  afterAll(async () => {
    await app.close();
  });

  it('logs one JSON line per request with method, path, status, duration and request id', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/test-logging?email=person@example.com')
      .set('X-Request-Id', 'log-test-1')
      .expect(200);

    const line = await lineFor(logs, 'log-test-1');
    expect(line).toMatchObject({
      level: 'info',
      service: 'safetyboard-api',
      request_id: 'log-test-1',
      req: { method: 'GET', path: '/api/v1/test-logging' },
      res: { status: 200 },
    });
    expect(typeof line.duration_ms).toBe('number');
    expect(typeof line.time).toBe('string');
  });

  it('never logs credentials, cookies or query strings', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/test-logging?token=query-secret')
      .set('X-Request-Id', 'log-test-2')
      .set('Authorization', 'Bearer header-secret-token')
      .set('Cookie', 'session=cookie-secret')
      .expect(200);

    const serialized = JSON.stringify(await lineFor(logs, 'log-test-2'));
    for (const secret of ['query-secret', 'header-secret-token', 'cookie-secret', 'Bearer']) {
      expect(serialized).not.toContain(secret);
    }
  });

  it('logs client errors as warnings', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/does-not-exist')
      .set('X-Request-Id', 'log-test-3')
      .expect(404);

    expect(await lineFor(logs, 'log-test-3')).toMatchObject({
      level: 'warn',
      res: { status: 404 },
    });
  });

  it('keeps tokens, credentials, emails and query data out of logged errors', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/test-logging/fail')
      .set('X-Request-Id', 'log-test-6')
      .expect(500);

    const line = await errorLineFor(logs, 'log-test-6');
    const serialized = JSON.stringify(line);
    for (const secret of [EMAIL, 'demo-only-pw', JWT, 'Secret incident title', 'INSERT INTO']) {
      expect(serialized).not.toContain(secret);
    }
    expect(line.err).toMatchObject({
      type: 'Error',
      code: '23505',
      message: 'insert failed for [email] via postgres://[credentials]@db:5432/x',
      cause: { type: 'Error', message: 'token was Bearer [token]' },
    });
  });

  it('redacts free-text messages too', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/test-logging/warn')
      .set('X-Request-Id', 'log-test-7')
      .expect(200);

    const warning = await waitFor(logs, (entry) => entry.context === 'LoggedController');
    expect(warning.msg).toBe('Could not reach redis://[credentials]@redis:6379 for [email]');
  });

  it('never logs uploaded file names or multipart fields', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/test-logging/upload')
      .set('X-Request-Id', 'log-test-8')
      .field('note', 'a private note')
      .attach('file', Buffer.from('%PDF-1.4'), FILE_NAME)
      .expect(201);

    const serialized = JSON.stringify(await lineFor(logs, 'log-test-8'));
    expect(serialized).not.toContain('Confidential-merger-plan');
    expect(serialized).not.toContain('a private note');
  });

  it('does not log health probes', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/health/live')
      .set('X-Request-Id', 'log-test-4')
      .expect(200);
    await request(app.getHttpServer())
      .get('/api/v1/test-logging')
      .set('X-Request-Id', 'log-test-5')
      .expect(200);

    await lineFor(logs, 'log-test-5');
    expect(logs.some((entry) => entry.request_id === 'log-test-4')).toBe(false);
  });
});

describe('serializeError', () => {
  it('keeps the type, a redacted message and stack, safe fields and the cause', () => {
    const serialized = serializeError(leakyError());
    expect(Object.keys(serialized).sort()).toEqual(['cause', 'code', 'message', 'stack', 'type']);
    expect(serialized.stack).toContain('[email]');
    expect(serialized.stack).not.toContain(EMAIL);
  });

  it('keeps numeric codes and statuses, and drops non-scalar ones', () => {
    const error = Object.assign(new TypeError('boom'), {
      errno: -111,
      syscall: 'connect',
      status: 503,
      statusCode: { nested: true },
    });
    expect(serializeError(error)).toMatchObject({
      type: 'TypeError',
      errno: -111,
      syscall: 'connect',
      status: 503,
    });
    expect(serializeError(error)).not.toHaveProperty('statusCode');
  });

  it("unwraps pino's serialized error to reach the original", () => {
    const wrapped = Object.defineProperty({ type: 'Error', detail: EMAIL }, 'raw', {
      value: leakyError(),
      enumerable: false,
    });
    expect(serializeError(wrapped)).toMatchObject({ type: 'Error', code: '23505' });
    expect(serializeError(wrapped)).not.toHaveProperty('detail');
    expect(serializeError({ type: 'Error', raw: 'not an error' })).toEqual({ type: 'object' });
  });

  it('follows aggregate errors and causes a few levels deep, then stops', () => {
    const deep = new Error('level 0', {
      cause: new Error('level 1', { cause: new Error('level 2', { cause: new Error('level 3') }) }),
    });
    const aggregate = new AggregateError([deep, `plain ${EMAIL}`], 'several failed');
    const serialized = serializeError(aggregate);
    expect(serialized.type).toBe('AggregateError');
    const [first, second] = serialized.errors as Record<string, unknown>[];
    expect(first).toMatchObject({
      message: 'level 0',
      cause: { message: 'level 1', cause: { message: 'level 2' } },
    });
    expect(
      ((first?.cause as Record<string, unknown>).cause as Record<string, unknown>).cause,
    ).toBeUndefined();
    // A thrown non-error is reduced to its type: its value could be anything.
    expect(second).toEqual({ type: 'string' });
  });
});

describe('the service field', () => {
  it('names the API by default, and the worker when it asks', () => {
    const config = { log: { level: 'info' } } as AppConfig;
    expect(createPinoHttpOptions(config).base).toEqual({ service: 'safetyboard-api' });
    expect(createPinoHttpOptions(config, 'safetyboard-worker').base).toEqual({
      service: 'safetyboard-worker',
    });
  });
});
