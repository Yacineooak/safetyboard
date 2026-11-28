# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Monorepo toolchain: pnpm 12 workspaces, Turborepo, strict TypeScript 6 base config, shared ESLint 10 flat config, Prettier, Conventional Commits hooks (husky, lint-staged, commitlint).
- `packages/shared`: domain vocabulary (roles, severities, incident and corrective-action statuses) with Zod schemas.
- `apps/api`: NestJS 12 (ESM) skeleton with URI versioning under `/api/v1` and a liveness endpoint.
- `apps/web`: Next.js 16 App Router skeleton with Tailwind CSS 4 and standalone output.
- Vitest 5 unit tests with v8 coverage and 80% thresholds in every package.
- GitHub Actions CI (lint, typecheck, unit and integration tests, production dependency audit, coverage summary) with actions pinned to commit SHAs; Dependabot for npm and GitHub Actions.
- ADR-0001 (toolchain) and ADR-0002 (S3-compatible storage).
