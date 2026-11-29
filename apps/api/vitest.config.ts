import { defineConfig } from 'vitest/config';

import { ignoreDecoratorMetadata } from './vitest.coverage.js';

export default defineConfig({
  test: {
    include: ['src/**/*.spec.ts', 'test/**/*.spec.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: [
        'src/**/*.spec.ts',
        // Process entry points: main.ts is exercised by the container healthcheck and
        // export-openapi.ts by `pnpm openapi:generate` (run in CI).
        'src/main.ts',
        'src/worker.ts',
        'src/openapi/export-openapi.ts',
        // Only meaningful against a real PostgreSQL: the integration suite covers them.
        'src/db/migrations/**',
        'src/db/cli/**',
        'src/db/admin.ts',
        'src/db/seed/seed.ts',
        // Domain code that runs SQL or talks to object storage: controllers, services, the actor
        // lookup, the audit writer, keyset pagination, the idempotency store, reference
        // counters and the S3 client. The integration suite owns their coverage (test/domain);
        // their pure helpers are unit-tested here.
        'src/{sites,incidents,actions,users,attachments,exports}/*.{controller,service}.ts',
        'src/storage/object-storage.ts',
        'src/jobs/{bull,job-queues,job-processors,job-runner,tenant-directory,worker.module}.ts',
        'src/events/{event-bus,event-stream,events.controller,domain-events}.ts',
        'src/kpi/{kpi-aggregation,kpi.controller}.ts',
        'src/notifications/*.ts',
        'src/exports/export-builder.ts',
        'src/users/current-actor.ts',
        'src/audit/audit-trail.ts',
        'src/common/pagination/keyset.ts',
        'src/common/idempotency/idempotency-store.ts',
        'src/incidents/incident-references.ts',
      ],
      ignoreNode: ignoreDecoratorMetadata,
      reporter: ['text', 'json-summary', 'lcov'],
      thresholds: {
        lines: 80,
        functions: 80,
        branches: 80,
        statements: 80,
        'src/tenancy/**': { lines: 90, functions: 90, branches: 90, statements: 90 },
        'src/auth/**': { lines: 90, functions: 90, branches: 90, statements: 90 },
      },
    },
  },
});
