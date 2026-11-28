# ADR-0003: OpenAPI 3.0.3, generated from Zod schemas

- Status: accepted
- Date: 2026-11-28

## Context

The API contract must be published as OpenAPI and turned into a typed client for the web app. The specification asks for OpenAPI 3.1 if supported, otherwise 3.0 with this record.

Request validation uses NestJS 12's native Standard Schema support: `@Body({ schema })` with a global `StandardSchemaValidationPipe`, here subclassed so failures become problem details. The schemas are Zod 4.

`@nestjs/swagger` 12.1.3 documents those schemas through Standard JSON Schema: the `~standard.jsonSchema` converter that Zod 4 implements. Its converter always requests the `openapi-3.0` target (`dist/services/standard-schema-openapi.converter.js`). Labelling the result `3.1.0` would publish 3.0-style schemas under a 3.1 header, for example `nullable: true` instead of type arrays.

## Decision

- **One source of truth.** The API publishes **OpenAPI 3.0.3**, generated from the Zod schemas that also validate requests. No hand-written DTO classes, and no second schema per route.
- **Generation is deterministic and committed.** `pnpm openapi:generate`:
  - builds the API and exports the document without starting the server or contacting Redis;
  - writes it to `packages/shared/openapi/openapi.json`;
  - generates `packages/shared/src/api/schema.ts` with `openapi-typescript`.
- **The client is `openapi-fetch`, typed by those types** (`createApiClient` in `@safetyboard/shared`).
- **Drift fails twice.** A unit test fails if the live document differs from the committed one, and CI regenerates everything and fails on any diff.
- **Errors are documented per operation** as `application/problem+json` with a shared `ProblemDetails` component, converted from the same Zod schema the clients parse errors with.

## Consequences

- `@nestjs/swagger` and Zod's converter define the 3.0 features we can use. Constructs without a 3.0 equivalent, such as `const` or tuple items, must be avoided in request and response schemas, or documented with a custom `standardSchemaConverter`.
- **Moving to 3.1** means changing the converter target and the `setOpenAPIVersion` call, once `@nestjs/swagger` supports emitting 3.1 from standard schemas. The contract test then shows exactly what changed.
- Swagger UI is served by the API at `/api/docs`, from bundled assets with no CDN, and the raw document at `/api/docs/openapi.json`.

## Alternatives considered

- **Hand-written 3.1 document:** it would drift from the validation code, which is exactly what the single source avoids.
- **class-validator DTOs:** the established Nest path, but it duplicates the Zod schemas the web app also needs, and Nest 12 now supports Standard Schema directly.
- **A third-party Zod/OpenAPI bridge (`nestjs-zod`):** redundant now that Nest and swagger handle Standard Schema themselves.
