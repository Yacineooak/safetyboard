import type { INestApplication } from '@nestjs/common';
import {
  DocumentBuilder,
  type OpenAPIObject,
  type SchemaObject,
  SwaggerModule,
} from '@nestjs/swagger';
import { problemDetailsSchema } from '@safetyboard/shared';
import { z } from 'zod';

import { BEARER_SECURITY_SCHEME } from '../auth/access-policy.js';
import { PROBLEM_SCHEMA_NAME } from './api-problem-responses.decorator.js';

/** Bumped with each API release; the document itself is the versioned contract. */
export const API_VERSION = '0.1.0';
export const OPENAPI_JSON_PATH = 'api/docs/openapi.json';

/** `HealthController` + `ready` → `healthReady`. */
function operationId(controllerKey: string, methodKey: string): string {
  const resource = controllerKey.replace(/Controller$/, '');
  return `${resource.charAt(0).toLowerCase()}${resource.slice(1)}${methodKey.charAt(0).toUpperCase()}${methodKey.slice(1)}`;
}

/**
 * Builds the OpenAPI document from the controllers and their Zod schemas. Schemas are converted
 * through Standard JSON Schema targeting OpenAPI 3.0 (see ADR-0003), so the document is 3.0.3.
 */
export function createOpenApiDocument(app: INestApplication): OpenAPIObject {
  const config = new DocumentBuilder()
    .setOpenAPIVersion('3.0.3')
    .setTitle('SafetyBoard API')
    .setDescription(
      'Multi-tenant safety incident and corrective-action API. Every error response is an RFC 9457 ' +
        'problem document (`application/problem+json`) whose `type` is documented in docs/api/problems.md.',
    )
    .setVersion(API_VERSION)
    .setLicense('MIT', 'https://opensource.org/licenses/MIT')
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description:
          'A Keycloak access token of the `safetyboard` realm whose `aud` includes `safetyboard-api`. ' +
          'Its `tenant_id` claim selects the tenant and its `roles` claim the permissions.',
      },
      BEARER_SECURITY_SCHEME,
    )
    .build();

  const document = SwaggerModule.createDocument(app, config, { operationIdFactory: operationId });

  const { $schema: _dialect, ...converted } = z.toJSONSchema(problemDetailsSchema, {
    target: 'openapi-3.0',
  });
  // Zod's JSON Schema type allows boolean sub-schemas, which OpenAPI 3.0 cannot express. The
  // problem schema contains none, so the converted object is a valid SchemaObject.
  const problemSchema = converted as SchemaObject;
  document.components = {
    ...document.components,
    schemas: { ...document.components?.schemas, [PROBLEM_SCHEMA_NAME]: problemSchema },
  };
  return document;
}

/** Serves Swagger UI at /api/docs and the raw document at /api/docs/openapi.json. */
export function setupOpenApi(app: INestApplication, document: OpenAPIObject): void {
  SwaggerModule.setup('api/docs', app, document, {
    jsonDocumentUrl: OPENAPI_JSON_PATH,
    raw: ['json'],
    customSiteTitle: 'SafetyBoard API',
  });
}
