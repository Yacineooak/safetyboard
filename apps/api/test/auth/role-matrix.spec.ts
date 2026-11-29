import { Controller, Get, HttpCode, Module, Param, Patch, Post } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import {
  problemTypeUri,
  canCompleteAction,
  canEditIncident,
  INCIDENT_STATUSES,
  incidentStatusSchema,
  ROLES,
  type Actor,
  type Capability,
  type Role,
} from '@safetyboard/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';

import { RequireCapability } from '../../src/auth/access-policy.js';
import { CurrentUser } from '../../src/auth/current-user.decorator.js';
import type { Principal } from '../../src/auth/principal.js';
import { ProblemException } from '../../src/common/problem/problem.exception.js';
import { FakeDataSource } from '../support/fake-data-source.js';
import { createTestApp } from '../support/test-app.js';
import { bearer } from '../support/tokens.js';

/*
 * The role matrix, enforced over HTTP on a test controller that stands in for the domain
 * routes of M5. Route-level cells are decided by the guards. The two conditional cells (a
 * reporter's own incident while it is reported, the owner of an action) are decided by the
 * resource rules the services will call, applied here to an incident or action described by
 * the request. Until M5 resolves `users.id` from the token, the probe uses `sub` as the id.
 */

const OTHER_USER = '00000000-0000-4000-8000-000000000001';
const ownerSchema = z.enum(['self', 'other', 'nobody']);

const actorOf = (user: Principal): Actor => ({ userId: user.subject, roles: user.roles });
const idOf = (owner: z.infer<typeof ownerSchema>, user: Principal) =>
  owner === 'self' ? user.subject : owner === 'other' ? OTHER_USER : null;

@Controller('test-matrix')
class RoleMatrixProbeController {
  @Get('incidents')
  @RequireCapability('read')
  list() {
    return { capability: 'read' };
  }

  @Post('incidents')
  @RequireCapability('incident:create')
  create() {
    return { capability: 'incident:create' };
  }

  @Patch('incidents/:reportedBy/:status')
  @RequireCapability('incident:edit')
  edit(
    @CurrentUser() user: Principal,
    @Param('reportedBy', { schema: ownerSchema.exclude(['nobody']) })
    reportedBy: 'self' | 'other',
    @Param('status', { schema: incidentStatusSchema }) status: z.infer<typeof incidentStatusSchema>,
  ) {
    const incident = { reportedBy: idOf(reportedBy, user) ?? OTHER_USER, status };
    if (!canEditIncident(actorOf(user), incident)) throw new ProblemException('forbidden');
    return { capability: 'incident:edit' };
  }

  @Post('incidents/actions')
  @RequireCapability('action:manage')
  manageActions() {
    return { capability: 'action:manage' };
  }

  @Post('actions/:owner/complete')
  @RequireCapability('action:complete')
  @HttpCode(200)
  complete(
    @CurrentUser() user: Principal,
    @Param('owner', { schema: ownerSchema }) owner: z.infer<typeof ownerSchema>,
  ) {
    if (!canCompleteAction(actorOf(user), { ownerId: idOf(owner, user) })) {
      throw new ProblemException('forbidden');
    }
    return { capability: 'action:complete' };
  }

  @Post('incidents/reopen')
  @RequireCapability('incident:reopen')
  reopen() {
    return { capability: 'incident:reopen' };
  }

  @Post('users')
  @RequireCapability('user:manage')
  users() {
    return { capability: 'user:manage' };
  }

  @Post('sites')
  @RequireCapability('site:manage')
  sites() {
    return { capability: 'site:manage' };
  }

  @Post('exports')
  @RequireCapability('export:csv')
  exportCsv() {
    return { capability: 'export:csv' };
  }
}

@Module({ controllers: [RoleMatrixProbeController] })
class RoleMatrixProbeModule {}

// The specification's matrix, written out here rather than derived from ROLE_MATRIX, so the
// expected outcome of each cell does not come from the code under test.
const UNCONDITIONAL: (readonly [
  Capability,
  'GET' | 'POST',
  string,
  Readonly<Record<Role, boolean>>,
])[] = [
  ['read', 'GET', 'incidents', { admin: true, manager: true, reporter: true, viewer: true }],
  [
    'incident:create',
    'POST',
    'incidents',
    { admin: true, manager: true, reporter: true, viewer: false },
  ],
  [
    'action:manage',
    'POST',
    'incidents/actions',
    { admin: true, manager: true, reporter: false, viewer: false },
  ],
  [
    'incident:reopen',
    'POST',
    'incidents/reopen',
    { admin: true, manager: false, reporter: false, viewer: false },
  ],
  ['user:manage', 'POST', 'users', { admin: true, manager: false, reporter: false, viewer: false }],
  ['site:manage', 'POST', 'sites', { admin: true, manager: false, reporter: false, viewer: false }],
  ['export:csv', 'POST', 'exports', { admin: true, manager: true, reporter: false, viewer: false }],
];

let app: NestExpressApplication;

beforeAll(async () => {
  app = await createTestApp({
    imports: [RoleMatrixProbeModule],
    database: new FakeDataSource(),
    env: { RATE_LIMIT_IP_MAX_REQUESTS: '100000' },
  });
});

afterAll(async () => {
  await app.close();
});

async function call(method: 'GET' | 'POST' | 'PATCH', path: string, roles: readonly string[]) {
  const http = request(app.getHttpServer());
  const url = `/api/v1/test-matrix/${path}`;
  const test =
    method === 'GET' ? http.get(url) : method === 'POST' ? http.post(url) : http.patch(url);
  return test.set('Authorization', await bearer({ roles }));
}

/** Nest answers 201 to a successful POST and 200 otherwise; a denied cell is always 403. */
const statusFor = (allowed: boolean, method: string) =>
  allowed ? (method === 'POST' ? 201 : 200) : 403;

describe('role matrix', () => {
  const unconditionalCells = UNCONDITIONAL.flatMap(([capability, method, path, expected]) =>
    ROLES.map((role) => ({ capability, method, path, role, allowed: expected[role] })),
  );

  it.each(unconditionalCells)(
    '$capability for $role: $allowed',
    async ({ capability, method, path, role, allowed }) => {
      const response = await call(method, path, [role]);

      expect(response.status).toBe(statusFor(allowed, method));
      if (allowed) expect(response.body).toEqual({ capability });
      else expect(response.body).toMatchObject({ status: 403, type: problemTypeUri('forbidden') });
    },
  );

  describe('incident:edit (reporter: own incidents until investigating)', () => {
    const cells = ROLES.flatMap((role) =>
      (['self', 'other'] as const).flatMap((reportedBy) =>
        INCIDENT_STATUSES.map((status) => ({
          role,
          reportedBy,
          status,
          allowed:
            role === 'admin' ||
            role === 'manager' ||
            (role === 'reporter' && reportedBy === 'self' && status === 'reported'),
        })),
      ),
    );

    it.each(cells)(
      '$role, reported by $reportedBy, $status: $allowed',
      async ({ role, reportedBy, status, allowed }) => {
        const response = await call('PATCH', `incidents/${reportedBy}/${status}`, [role]);
        expect(response.status).toBe(allowed ? 200 : 403);
      },
    );
  });

  describe('action:complete (reporter: only as the owner)', () => {
    const cells = ROLES.flatMap((role) =>
      (['self', 'other', 'nobody'] as const).map((owner) => ({
        role,
        owner,
        allowed:
          role === 'admin' || role === 'manager' || (role === 'reporter' && owner === 'self'),
      })),
    );

    it.each(cells)('$role, owner $owner: $allowed', async ({ role, owner, allowed }) => {
      const response = await call('POST', `actions/${owner}/complete`, [role]);
      expect(response.status).toBe(allowed ? 200 : 403);
    });
  });

  describe('callers without an application role', () => {
    const routes: (readonly ['GET' | 'POST' | 'PATCH', string])[] = [
      ...UNCONDITIONAL.map(([, method, path]) => [method, path] as const),
      ['PATCH', 'incidents/self/reported'],
      ['POST', 'actions/self/complete'],
    ];

    it.each(routes)('are forbidden %s %s', async (method, path) => {
      const response = await call(method, path, ['offline_access', 'uma_authorization']);
      expect(response.status).toBe(403);
    });
  });

  it('grants the union of several roles', async () => {
    expect((await call('POST', 'exports', ['viewer', 'manager'])).status).toBe(201);
    expect((await call('POST', 'sites', ['reporter', 'manager'])).status).toBe(403);
  });

  it('answers 401, not 403, when the token is missing', async () => {
    const response = await request(app.getHttpServer()).post('/api/v1/test-matrix/sites');
    expect(response.status).toBe(401);
  });
});
