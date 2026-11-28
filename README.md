# SafetyBoard

A multi-tenant web application for reporting safety incidents and tracking corrective actions through a controlled workflow. It is a reference implementation built with synthetic data. Two design goals drive it: the database itself enforces tenant isolation (PostgreSQL Row-Level Security), and a Next.js backend-for-frontend keeps OIDC tokens out of the browser.

> **Status: early development.** The monorepo toolchain and CI are in place (milestone M0). The local infrastructure, API, database and UI are being built milestone by milestone; see [CHANGELOG.md](CHANGELOG.md). This README will document the full system as it lands.

## Stack

| Area     | Choice                                                                       |
| -------- | ---------------------------------------------------------------------------- |
| Monorepo | pnpm 12 workspaces, Turborepo                                                |
| Web      | Next.js 16 (App Router), React 19, Tailwind CSS 4                            |
| API      | NestJS 12 (ESM, Express adapter)                                             |
| Data     | PostgreSQL 16 with Row-Level Security, Redis (BullMQ), S3-compatible storage |
| Auth     | Keycloak (OIDC, Authorization Code + PKCE)                                   |
| Quality  | TypeScript 6 (strict), ESLint 10, Prettier, Vitest 5, GitHub Actions         |

## Getting started

Requires Node.js 24.22.3 (see `.node-version`) and Corepack, which ships with Node 24.

```sh
corepack enable
pnpm install
pnpm verify   # lint, typecheck, unit + integration tests, dependency audit
pnpm dev      # api on http://localhost:4000, web on http://localhost:3000
```

The API answers `GET /api/v1/health/live` with `{"status":"ok"}`.

## Repository layout

```
apps/api         NestJS REST API
apps/web         Next.js web app and backend-for-frontend
packages/shared  Domain vocabulary and schemas shared by both apps
docs/adr         Architecture decision records
```

## Design decisions

- [ADR-0001: Node 24, TypeScript 6, ESM and Vitest for the API](docs/adr/0001-toolchain-node24-ts6-esm-vitest.md)
- [ADR-0002: RustFS instead of MinIO for local S3 storage](docs/adr/0002-object-storage-rustfs.md)

## License

[MIT](LICENSE)
