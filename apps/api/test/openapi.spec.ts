import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import type { OpenAPIObject } from '@nestjs/swagger';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createOpenApiDocument, setupOpenApi } from '../src/openapi/openapi.js';
import { createTestApp } from './support/test-app.js';

const CONTRACT = fileURLToPath(
  new URL('../../../packages/shared/openapi/openapi.json', import.meta.url),
);

describe('OpenAPI document', () => {
  let app: NestExpressApplication;
  let document: OpenAPIObject;

  beforeAll(async () => {
    app = await createTestApp({
      // Same order as main.ts: Swagger UI routes must exist before the app initialises.
      beforeInit: (instance) => {
        document = createOpenApiDocument(instance);
        setupOpenApi(instance, document);
      },
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it('matches the committed contract (run `pnpm openapi:generate` after API changes)', async () => {
    const committed: unknown = JSON.parse(await readFile(CONTRACT, 'utf8'));
    expect(JSON.parse(JSON.stringify(document))).toEqual(committed);
  });

  it('is OpenAPI 3.0 with stable operation ids', () => {
    expect(document.openapi).toBe('3.0.3');
    const operationIds = Object.values(document.paths).flatMap((item) =>
      Object.values(item as Record<string, { operationId?: string }>).map((op) => op.operationId),
    );
    expect(operationIds).toEqual(expect.arrayContaining(['healthLive', 'healthReady']));
    expect(new Set(operationIds).size).toBe(operationIds.length);
  });

  it('documents errors as problem+json responses', () => {
    const ready = document.paths['/api/v1/health/ready']?.get;
    expect(ready?.responses['503']).toMatchObject({
      content: {
        'application/problem+json': { schema: { $ref: '#/components/schemas/ProblemDetails' } },
      },
    });
    const problemSchema = document.components?.schemas?.ProblemDetails;
    expect(problemSchema).toMatchObject({ type: 'object' });
    expect(problemSchema && 'required' in problemSchema ? problemSchema.required : []).toEqual(
      expect.arrayContaining(['type', 'title', 'status', 'request_id']),
    );
  });

  it('maps every domain route to the role-matrix capability it requires', () => {
    const required = Object.fromEntries(
      Object.values(document.paths).flatMap((item) =>
        Object.values(item as Record<string, Record<string, unknown>>).map(
          (op): [string, string] => [
            String(op.operationId),
            (op['x-required-capability'] as { capability?: string } | undefined)?.capability ??
              (op.security === undefined ? 'public' : 'authenticated'),
          ],
        ),
      ),
    );
    // Written out from the specification's matrix, not derived from the decorators.
    expect(required).toEqual({
      healthLive: 'public',
      healthReady: 'public',
      meGet: 'authenticated',
      usersList: 'read',
      sitesList: 'read',
      sitesGet: 'read',
      sitesCreate: 'site:manage',
      sitesUpdate: 'site:manage',
      sitesRemove: 'site:manage',
      incidentsList: 'read',
      incidentsGet: 'read',
      incidentsTimeline: 'read',
      incidentsCreate: 'incident:create',
      incidentsUpdate: 'incident:edit',
      incidentsTransition: 'incident:edit',
      incidentActionsList: 'read',
      incidentActionsCreate: 'action:manage',
      actionsList: 'read',
      actionsGet: 'read',
      actionsUpdate: 'action:manage',
      actionsComplete: 'action:complete',
      attachmentsList: 'read',
      attachmentsDownload: 'read',
      // Attaching evidence is editing the incident (ADR-0007).
      attachmentsUpload: 'incident:edit',
      exportsStart: 'export:csv',
      exportsStatus: 'export:csv',
      eventsSubscribe: 'read',
      kpiList: 'read',
    });
  });

  it('serves the document and Swagger UI', async () => {
    const json = await request(app.getHttpServer()).get('/api/docs/openapi.json').expect(200);
    expect(json.body).toMatchObject({ openapi: '3.0.3', info: { title: 'SafetyBoard API' } });
    await request(app.getHttpServer()).get('/api/docs').expect(200);
  });
});
