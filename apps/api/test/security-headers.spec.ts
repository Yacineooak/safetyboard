import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { API_CSP, DOCS_CSP } from '../src/common/http/security-headers.js';
import { createOpenApiDocument, setupOpenApi } from '../src/openapi/openapi.js';
import { createTestApp } from './support/test-app.js';

const EXPECTED = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'cache-control': 'no-store',
};

describe('security headers', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    app = await createTestApp({
      beforeInit: (instance) => {
        setupOpenApi(instance, createOpenApiDocument(instance));
      },
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it.each([
    ['a public route', '/api/v1/health/live', 200],
    ['an unknown route', '/api/v1/does-not-exist', 404],
    ['a route that needs a token', '/api/v1/incidents', 401],
  ])('are on every response: %s', async (_label, path, status) => {
    const response = await request(app.getHttpServer()).get(path).expect(status);
    expect(response.headers).toMatchObject(EXPECTED);
    expect(response.headers['content-security-policy']).toBe(API_CSP);
  });

  it('give JSON responses a policy that allows nothing, framing included', () => {
    expect(API_CSP).toContain("default-src 'none'");
    expect(API_CSP).toContain("frame-ancestors 'none'");
  });

  it('let the Swagger UI page load its own assets, and only its own scripts', async () => {
    const page = await request(app.getHttpServer()).get('/api/docs').expect(200);
    expect(page.headers['content-security-policy']).toBe(DOCS_CSP);
    expect(DOCS_CSP).toContain("script-src 'self'");
    expect(DOCS_CSP).not.toMatch(/script-src[^;]*'unsafe-inline'/);
    expect(DOCS_CSP).toContain("frame-ancestors 'none'");

    const asset = await request(app.getHttpServer())
      .get('/api/docs/swagger-ui-init.js')
      .expect(200);
    expect(asset.headers['content-security-policy']).toBe(DOCS_CSP);
    expect(asset.headers['x-content-type-options']).toBe('nosniff');

    const json = await request(app.getHttpServer()).get('/api/docs/openapi.json').expect(200);
    expect(json.headers).toMatchObject(EXPECTED);
    expect(json.headers['content-security-policy']).toBe(DOCS_CSP);
  });

  it('send no CORS headers: no browser origin may call the API by default', async () => {
    const preflight = await request(app.getHttpServer())
      .options('/api/v1/incidents')
      .set('Origin', 'https://evil.example')
      .set('Access-Control-Request-Method', 'GET')
      .set('Access-Control-Request-Headers', 'authorization');
    expect(preflight.headers['access-control-allow-origin']).toBeUndefined();

    const simple = await request(app.getHttpServer())
      .get('/api/v1/health/live')
      .set('Origin', 'http://localhost:3000')
      .expect(200);
    expect(simple.headers['access-control-allow-origin']).toBeUndefined();
  });
});

describe('CORS with an allowlist', () => {
  let app: NestExpressApplication;
  const ALLOWED = 'https://app.example.com';

  beforeAll(async () => {
    app = await createTestApp({ env: { CORS_ALLOWED_ORIGINS: ALLOWED } });
  });

  afterAll(async () => {
    await app.close();
  });

  it('answers a listed origin with exactly that origin, never a wildcard or credentials', async () => {
    const preflight = await request(app.getHttpServer())
      .options('/api/v1/incidents')
      .set('Origin', ALLOWED)
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'authorization, content-type, idempotency-key')
      .expect(204);
    expect(preflight.headers['access-control-allow-origin']).toBe(ALLOWED);
    expect(preflight.headers['access-control-allow-credentials']).toBeUndefined();
    expect(preflight.headers['access-control-allow-headers']).toBe(
      'authorization,content-type,idempotency-key,x-request-id',
    );
    expect(preflight.headers.vary).toContain('Origin');

    const simple = await request(app.getHttpServer())
      .get('/api/v1/health/live')
      .set('Origin', ALLOWED)
      .expect(200);
    expect(simple.headers['access-control-allow-origin']).toBe(ALLOWED);
    expect(simple.headers['access-control-expose-headers']).toContain('x-request-id');
  });

  it.each([
    'https://evil.example',
    'https://app.example.com.evil.example',
    'http://app.example.com',
    'null',
  ])('answers %s without an allow-origin header', async (origin) => {
    const preflight = await request(app.getHttpServer())
      .options('/api/v1/incidents')
      .set('Origin', origin)
      .set('Access-Control-Request-Method', 'GET');
    expect(preflight.headers['access-control-allow-origin']).toBeUndefined();
  });
});
