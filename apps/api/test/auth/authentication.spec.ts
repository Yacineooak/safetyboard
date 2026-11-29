import { Controller, Get, Module } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { problemDetailsSchema, problemTypeUri } from '@safetyboard/shared';
import type { JWTVerifyGetKey } from 'jose';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';

import { Authenticated, Public, RequireCapability } from '../../src/auth/access-policy.js';
import { CurrentUser } from '../../src/auth/current-user.decorator.js';
import type { Principal } from '../../src/auth/principal.js';
import { MissingAccessPolicyError } from '../../src/auth/route-access-audit.js';
import { FakeDataSource } from '../support/fake-data-source.js';
import { createTestApp, type TestAppOptions } from '../support/test-app.js';
import { ALDER, bearer, createSigningKey, signAccessToken } from '../support/tokens.js';

@Controller('test-auth')
class AuthProbeController {
  @Get('open')
  @Public()
  open() {
    return { open: true };
  }

  @Get('misused')
  @Public()
  misused(@CurrentUser() user: Principal) {
    return { sub: user.subject };
  }
}

@RequireCapability('read')
@Controller('test-auth-class')
class ClassPolicyController {
  @Get('read')
  read() {
    return { ok: true };
  }

  @Get('admin')
  @RequireCapability('user:manage')
  admin() {
    return { ok: true };
  }

  @Get('anyone')
  @Authenticated()
  anyone() {
    return { ok: true };
  }
}

@Module({ controllers: [AuthProbeController, ClassPolicyController] })
class AuthProbeModule {}

@Controller('test-undeclared')
class UndeclaredController {
  @Get()
  forgotten() {
    return { leaked: true };
  }

  @Get('fine')
  @Public()
  fine() {
    return { ok: true };
  }

  /** Not a route: never audited. */
  helper() {
    return 1;
  }
}

@Module({ controllers: [UndeclaredController] })
class UndeclaredModule {}

const UNAUTHORIZED = problemTypeUri('unauthorized');

describe('authentication', () => {
  let app: NestExpressApplication | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  async function start(options: TestAppOptions = {}) {
    app = await createTestApp({
      imports: [AuthProbeModule],
      database: new FakeDataSource(),
      ...options,
    });
    return request(app.getHttpServer());
  }

  describe('GET /api/v1/me', () => {
    it("returns the token's subject, tenant and roles", async () => {
      const http = await start();
      const sub = 'f4bb00cf-64f8-4535-b9a2-71149ec141f7';

      const response = await http
        .get('/api/v1/me')
        .set('Authorization', await bearer({ sub, tenantId: ALDER, roles: ['manager'] }))
        .expect(200);

      // The fake database has no users row: no profile in this tenant.
      expect(response.body).toEqual({ sub, tenant_id: ALDER, roles: ['manager'], user_id: null });
    });

    it('answers a caller without any application role (they get 403 everywhere else)', async () => {
      const http = await start();
      const token = await bearer({ roles: ['offline_access'] });

      const me = await http.get('/api/v1/me').set('Authorization', token).expect(200);
      expect(me.body).toMatchObject({ roles: [] });
      await http.get('/api/v1/test-auth-class/read').set('Authorization', token).expect(403);
    });
  });

  it('answers 401 with a Bearer challenge when no token is sent', async () => {
    const http = await start();

    const response = await http.get('/api/v1/me').expect(401);

    expect(response.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(response.headers['www-authenticate']).toBe('Bearer realm="safetyboard"');
    expect(problemDetailsSchema.parse(response.body)).toMatchObject({
      type: UNAUTHORIZED,
      status: 401,
      detail: 'This resource requires a bearer access token.',
    });
  });

  it('treats another authentication scheme as no token', async () => {
    const http = await start();
    const response = await http
      .get('/api/v1/me')
      .set('Authorization', 'Basic YWRtaW46ZGVtby1vbmx5')
      .expect(401);
    expect(response.headers['www-authenticate']).toBe('Bearer realm="safetyboard"');
  });

  it('reads tokens from the Authorization header only, never a query string or cookie', async () => {
    const http = await start();
    const token = await signAccessToken();

    await http.get(`/api/v1/me?access_token=${token}`).expect(401);
    await http.get('/api/v1/me').set('Cookie', `access_token=${token}`).expect(401);
    await http.get('/api/v1/me').set('X-Access-Token', token).expect(401);
  });

  it.each<[string, () => Promise<string>, string]>([
    ['an expired token', () => bearer({ expiresIn: -120 }), 'The access token has expired.'],
    [
      'a token that is not valid yet',
      () => bearer({ notBefore: 120 }),
      'The access token is not valid yet.',
    ],
    [
      'a malformed header',
      () => Promise.resolve('Bearer two tokens'),
      'The access token is not valid for this API.',
    ],
    [
      'a token for another audience',
      () => bearer({ claims: { aud: 'account' } }),
      'The access token is not valid for this API.',
    ],
    [
      'a token from another issuer',
      () => bearer({ claims: { iss: 'https://evil.example/realms/safetyboard' } }),
      'The access token is not valid for this API.',
    ],
    [
      'a token without a tenant',
      () => bearer({ tenantId: null }),
      'The access token is not valid for this API.',
    ],
    [
      'a token signed by another key',
      async () => bearer({ key: await createSigningKey() }),
      'The access token is not valid for this API.',
    ],
  ])('answers 401 invalid_token for %s', async (_label, header, detail) => {
    const http = await start();

    const response = await http
      .get('/api/v1/me')
      .set('Authorization', await header())
      .expect(401);

    expect(problemDetailsSchema.parse(response.body)).toMatchObject({ type: UNAUTHORIZED, detail });
    expect(response.headers['www-authenticate']).toBe(
      `Bearer realm="safetyboard", error="invalid_token", error_description="${detail.slice(0, -1)}"`,
    );
  });

  it('answers 503 and no challenge when the signing keys cannot be fetched', async () => {
    const unreachable: JWTVerifyGetKey = () => Promise.reject(new TypeError('fetch failed'));
    const http = await start({ keySet: unreachable });

    const response = await http
      .get('/api/v1/me')
      .set('Authorization', await bearer())
      .expect(503);

    expect(problemDetailsSchema.parse(response.body)).toMatchObject({
      type: problemTypeUri('service-unavailable'),
      detail: 'Authentication is temporarily unavailable.',
    });
    expect(response.headers['www-authenticate']).toBeUndefined();
  });

  describe('public routes', () => {
    it('serve without a token, and ignore an invalid one', async () => {
      const database = new FakeDataSource();
      const http = await start({ database });

      await http.get('/api/v1/test-auth/open').expect(200, { open: true });
      await http.get('/api/v1/test-auth/open').set('Authorization', 'Bearer forged').expect(200);
      await http
        .get('/api/v1/health/live')
        .set('Authorization', await bearer({ expiresIn: -60 }))
        .expect(200);

      expect(database.queries).toEqual([]);
    });

    it('include the API documentation', async () => {
      const { setupOpenApi, createOpenApiDocument } = await import('../../src/openapi/openapi.js');
      const http = await start({
        beforeInit: (instance) => {
          setupOpenApi(instance, createOpenApiDocument(instance));
        },
      });

      await http.get('/api/docs').expect(200);
      await http.get('/api/docs/openapi.json').expect(200);
    });

    it('fail with 500 when a handler asks for the caller', async () => {
      const http = await start();
      const response = await http.get('/api/v1/test-auth/misused').expect(500);
      expect(problemDetailsSchema.parse(response.body).type).toBe(problemTypeUri('internal-error'));
    });
  });

  describe('access policies', () => {
    it('apply from the controller, and a method policy overrides it', async () => {
      const http = await start();
      const viewer = await bearer({ roles: ['viewer'] });
      const admin = await bearer({ roles: ['admin'] });

      await http.get('/api/v1/test-auth-class/read').set('Authorization', viewer).expect(200);
      await http.get('/api/v1/test-auth-class/admin').set('Authorization', viewer).expect(403);
      await http.get('/api/v1/test-auth-class/admin').set('Authorization', admin).expect(200);
      await http
        .get('/api/v1/test-auth-class/anyone')
        .set('Authorization', await bearer({ roles: [] }))
        .expect(200);
      await http.get('/api/v1/test-auth-class/anyone').expect(401);
    });

    it('are required on every route: the application refuses to start otherwise', async () => {
      const failure = createTestApp({ imports: [UndeclaredModule] });

      await expect(failure).rejects.toBeInstanceOf(MissingAccessPolicyError);
      await expect(failure).rejects.toMatchObject({ routes: ['UndeclaredController.forgotten'] });
    });
  });
});
