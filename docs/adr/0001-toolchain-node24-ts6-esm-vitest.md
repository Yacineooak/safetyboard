# ADR-0001: Node 24, TypeScript 6, ESM and Vitest for the API

- Status: accepted
- Date: 2026-11-28

## Context

The original specification asks for "current stable" tooling with exact pins, and Jest for the API tests. On 2026-11-28 the npm registry showed several facts that conflict with a naive "use the latest of everything":

- **Node.js:** 20 reached end of life in April 2026. 24 (Krypton) is in LTS, and 26 (Lithium) entered LTS in October 2026. Vitest 5 requires `^22.12 || ^24 || >=26`; TypeORM 1.x requires `>=24.11` on the 24 line.
- **TypeScript:** `latest` is 7.0.2, the native (Go) compiler. typescript-eslint 8.74 declares `typescript: >=4.8.4 <6.1.0`; TS 7 is only reachable through `@typescript/native` 7.1 dev builds. `@nestjs/swagger` 12 declares `typescript: ^5.5 || ^6.0`, because its CLI plugin uses the compiler API.
- **NestJS 12:** its core packages are ESM-only (`"type": "module"`), and `nest new` defaults to an ESM project tested with Vitest. A CommonJS app can still load them through `require(esm)`, and Jest can only do that on Node ≥ 24.9.
- **ESLint:** npm marks ESLint 9 as no longer supported. `eslint-config-next` 16.4.6 bundles `eslint-plugin-react` 7.37.5, `eslint-plugin-jsx-a11y` 6.10.2 and `eslint-plugin-import` 2.32.0, and their peer ranges stop at ESLint 9.

## Decision

- **Node 24.22.3**, pinned in `.node-version` and enforced through `engines` and `engineStrict`. Moving to 26 means changing those two places.
- **TypeScript 6.0.3** until the lint and Nest tooling supports the native compiler.
- **API as ESM, tested with Vitest 5**, like the web app and the shared package. One test runner and one config style across the monorepo. This deviates from the specification's "Jest (API)".
- **ESLint 10.16** with a shared flat config (`eslint.config.base.mjs`, typescript-eslint `strictTypeChecked`).
- **pnpm 12.23** with `minimumReleaseAge: 1440`: no dependency version younger than 24 hours is resolved.

## Verification

- **Decorator metadata:** Nest's constructor injection needs `emitDecoratorMetadata`. Vitest 5 runs on Vite 8, whose Oxc transformer emits it. A throwaway spec injecting a service by constructor type passed before this ADR was written.
- **Next.js lint plugins on ESLint 10:** a throwaway component with deliberate violations was reported by `react-hooks`, `@next/next/no-img-element` and `jsx-a11y/alt-text`. The plugins load and report correctly; pnpm still prints "unmet peer" warnings for the three plugins above.

## Consequences

- Relative imports in the API and the shared package end in `.js` (NodeNext resolution).
- `verbatimModuleSyntax` is on, so type-only imports must use `import type`. `@typescript-eslint/no-import-type-side-effects` enforces this. A test failed in practice when `import { type App } from 'supertest/types.js'` was still loaded at runtime.
- The unmet-peer warnings for Next's bundled lint plugins are an accepted risk until those plugins declare ESLint 10. Upgrading `eslint-config-next` should clear them.
- Freshly published versions need a day before they can be installed. That is deliberate.

## Alternatives considered

- **CommonJS + Jest, as originally specified:** works on Node ≥ 24.9, but goes against the upstream NestJS 12 default and relies on `require(esm)` inside Jest's module sandbox.
- **ESLint 9:** fully satisfies the Next plugins' peer ranges, but it is unsupported upstream.
- **Node 26:** newest LTS, but it does not bundle Corepack, and the ecosystem has been on it for less time. Revisit at the next toolchain review.
