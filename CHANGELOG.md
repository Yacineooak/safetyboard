# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Local stack (`docker compose up -d --wait`):
  - Services: PostgreSQL 16, Redis 8, Keycloak 26.8, RustFS (S3), Mailpit, plus the API and web images. Every image is pinned by tag and digest, has a healthcheck and binds to localhost only.
  - Keycloak realm `safetyboard`:
    - two fictional tenants with ten demo users;
    - a confidential BFF client restricted to Authorization Code + PKCE;
    - `tenant_id` and `roles` claims, and the `safetyboard-api` audience;
    - `tenant_id` declared admin-only in the user profile.
  - PostgreSQL bootstrap: `safetyboard_owner` and `safetyboard_app` roles (no superuser, no BYPASSRLS) and a locked-down public schema.
  - Idempotent bucket init: private attachment and export buckets; exports expire after one day.
  - Multi-stage, non-root, read-only-filesystem Dockerfiles for the API and web (`turbo prune`, `pnpm deploy`, Next.js standalone output).
  - `pnpm stack:verify`: end-to-end checks of the running stack. CI runs it in a new `compose-smoke` job.
  - `docs/local-development.md`; Dependabot updates for Dockerfile and compose images.
- Monorepo toolchain: pnpm 12 workspaces, Turborepo, strict TypeScript 6 base config, shared ESLint 10 flat config, Prettier, Conventional Commits hooks (husky, lint-staged, commitlint).
- `packages/shared`: domain vocabulary (roles, severities, incident and corrective-action statuses) with Zod schemas.
- `apps/api`: NestJS 12 (ESM) skeleton with URI versioning under `/api/v1` and a liveness endpoint.
- `apps/web`: Next.js 16 App Router skeleton with Tailwind CSS 4 and standalone output.
- Vitest 5 unit tests with v8 coverage and 80% thresholds in every package.
- GitHub Actions CI (lint, typecheck, unit and integration tests, production dependency audit, coverage summary) with actions pinned to commit SHAs; Dependabot for npm and GitHub Actions.
- ADR-0001 (toolchain) and ADR-0002 (S3-compatible storage).
