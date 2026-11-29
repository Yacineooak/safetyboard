import type { INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Queue } from 'bullmq';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { parseWorkerEnv } from '../../src/config/env.js';
import { BOM } from '../../src/exports/csv.js';
import type { ExportStatusDto } from '../../src/exports/exports.schemas.js';
import type { IncidentDto } from '../../src/incidents/incidents.schemas.js';
import { createBullConnection } from '../../src/jobs/bull.js';
import { QUEUES, utcDay } from '../../src/jobs/queues.js';
import { WorkerModule } from '../../src/jobs/worker.module.js';
import { WorkerHealth } from '../../src/jobs/worker-health.js';
import { ALDER, BIRCH, startDomainApp, type DomainFixture } from '../support/domain-app.js';
import { startMailpit, type MailpitFixture } from '../support/mailpit.js';
import { EXPORTS_BUCKET } from '../support/storage.js';
import { TEST_ISSUER } from '../support/tokens.js';

/*
 * The worker end to end: PostgreSQL as safetyboard_app, Redis, RustFS and Mailpit (the compose
 * images), the real worker module in this process, and the API for exports and KPIs. Every job
 * that touches tenant data runs in its tenant's transaction; these tests check that each one
 * sees and writes only its own tenant.
 */

let f: DomainFixture;
let mailpit: MailpitFixture;
let worker: INestApplicationContext;
let site: string;

const CRLF = String.fromCharCode(13, 10);
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const today = utcDay();

async function until<T>(check: () => Promise<T | undefined>, timeoutMs = 20_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error('timed out waiting for the worker');
    await delay(100);
  }
}

/** Adds a job to one of the worker's queues, as a schedule or the API would. */
async function enqueue(queue: string, data: object, jobId: string): Promise<void> {
  const connection = createBullConnection(f.env.REDIS_URL ?? '', 'jobs-test', 'producer');
  const producer = new Queue(queue, { connection });
  await producer.add('test', data, { jobId });
  await producer.close();
  connection.disconnect();
}

/** The result of a job once it has completed (throws if it failed). */
async function resultOf(queue: string, jobId: string): Promise<unknown> {
  const connection = createBullConnection(f.env.REDIS_URL ?? '', 'jobs-test', 'producer');
  const reader = new Queue(queue, { connection });
  try {
    return await until(async () => {
      // State first: a job read before it finished would carry no result yet.
      const state = await reader.getJobState(jobId);
      if (state !== 'completed' && state !== 'failed') return undefined;
      const job = await reader.getJob(jobId);
      if (state === 'failed') throw new Error(job?.failedReason);
      return job?.returnvalue as unknown;
    });
  } finally {
    await reader.close();
    connection.disconnect();
  }
}

beforeAll(async () => {
  [f, mailpit] = await Promise.all([
    startDomainApp({
      storage: true,
      redis: true,
      env: { EXPORT_URL_TTL_SECONDS: '3', RATE_LIMIT_EXPORT_MAX_REQUESTS: '3' },
    }),
    startMailpit(),
  ]);
  const config = parseWorkerEnv({
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    AUTH_ISSUER: TEST_ISSUER,
    ...f.env,
    SMTP_URL: mailpit.smtpUrl,
    WORKER_HEALTH_PORT: '0',
  });
  worker = await NestFactory.createApplicationContext(WorkerModule.register(config), {
    logger: false,
  });
  await worker.init();
  const [row] = await f.sql<{ id: string }>(
    'SELECT id FROM sites WHERE tenant_id = $1 ORDER BY name LIMIT 1',
    [ALDER],
  );
  site = row?.id ?? '';
}, 300_000);

afterAll(async () => {
  await worker.close();
  await Promise.all([f.close(), mailpit.container.stop().catch(() => undefined)]);
});

describe('the worker', () => {
  it('reports healthy while every queue worker runs', async () => {
    await expect(worker.get(WorkerHealth).healthy()).resolves.toBe(true);
  });

  it('schedules the nightly jobs', async () => {
    const connection = createBullConnection(f.env.REDIS_URL ?? '', 'jobs-test', 'producer');
    const schedulers = await Promise.all(
      [QUEUES.kpi, QUEUES.reminders, QUEUES.maintenance].map(async (name) => {
        const queue = new Queue(name, { connection });
        const found = await queue.getJobSchedulers();
        await queue.close();
        return found.map((s) => `${s.key}@${s.pattern ?? ''}`);
      }),
    );
    connection.disconnect();
    expect(schedulers).toEqual([
      ['kpi-aggregate-nightly@0 2 * * *'],
      ['overdue-reminders-nightly@0 7 * * *'],
      ['maintenance-nightly@30 3 * * *'],
    ]);
  });
});

describe('kpi-aggregate', () => {
  async function expected(tenantId: string, day = today) {
    const [row] = await f.sql<{
      open_incidents: number;
      overdue_actions: number;
    }>(
      `SELECT (SELECT count(*)::int FROM incidents WHERE tenant_id = $1 AND status <> 'closed') AS open_incidents,
              (SELECT count(*)::int FROM corrective_actions WHERE tenant_id = $1
                  AND status IN ('open', 'in_progress') AND due_date < $2::date) AS overdue_actions`,
      [tenantId, day],
    );
    return row;
  }

  it("writes every tenant's figures for today at startup, each from its own rows", async () => {
    const rows = await until(async () => {
      const found = await f.sql<{
        tenant_id: string;
        open_incidents: number;
        overdue_actions: number;
      }>(
        'SELECT tenant_id, open_incidents, overdue_actions FROM kpi_daily WHERE day = $1 ORDER BY tenant_id',
        [today],
      );
      return found.length === 2 ? found : undefined;
    });

    for (const row of rows) {
      expect(row).toMatchObject({ ...(await expected(row.tenant_id)) });
    }
    expect(rows.map((r) => r.tenant_id).sort()).toEqual([ALDER, BIRCH].sort());
  });

  it('replaces the row on a re-run of the same day', async () => {
    await enqueue(
      QUEUES.kpi,
      { kind: 'tenant', tenantId: ALDER, day: today },
      `kpi-rerun-${String(Date.now())}`,
    );
    await delay(1_000);
    const rows = await f.sql('SELECT 1 FROM kpi_daily WHERE tenant_id = $1 AND day = $2', [
      ALDER,
      today,
    ]);
    expect(rows).toHaveLength(1);
  });

  it("serves the figures to the tenant's readers through GET /kpis, and only theirs", async () => {
    const response = await f
      .http()
      .get('/api/v1/kpis')
      .set('Authorization', await f.auth('viewer@alder.example'))
      .expect(200);
    const items = (response.body as { items: { day: string; open_incidents: number }[] }).items;
    expect(items.map((i) => i.day)).toEqual([today]);
    expect(items[0]?.open_incidents).toBe((await expected(ALDER))?.open_incidents);
  });

  it('has no mean time to close for a day without closures in its window', async () => {
    const day = '2020-01-15';
    const jobId = `kpi-past-${String(Date.now())}`;
    await enqueue(QUEUES.kpi, { kind: 'tenant', tenantId: ALDER, day }, jobId);
    expect(await resultOf(QUEUES.kpi, jobId)).toEqual(await expected(ALDER, day));

    const response = await f
      .http()
      .get(`/api/v1/kpis?from=${day}&to=${day}`)
      .set('Authorization', await f.auth('viewer@alder.example'))
      .expect(200);
    expect((response.body as { items: unknown[] }).items).toEqual([
      expect.objectContaining({ day, mean_hours_to_close: null }),
    ]);
  });
});

describe('overdue-reminders', () => {
  it('emails each owner their own overdue actions, once per day', async () => {
    await mailpit.clear();
    const owners = await f.sql<{ email: string; tenant_id: string; references: string[] }>(
      `SELECT u.email, u.tenant_id, array_agg(i.reference ORDER BY i.reference) AS references
         FROM corrective_actions a
         JOIN users u ON u.id = a.owner_id
         JOIN incidents i ON i.id = a.incident_id
        WHERE a.status IN ('open', 'in_progress') AND a.due_date < $1::date
        GROUP BY u.email, u.tenant_id`,
      [today],
    );
    expect(owners.length).toBeGreaterThan(0);

    await enqueue(QUEUES.reminders, { kind: 'fan-out' }, `reminders-fan-out-${String(Date.now())}`);
    const messages = await until(async () => {
      const caught = await mailpit.messages();
      return caught.length >= owners.length ? caught : undefined;
    });

    expect(messages.map((m) => m.to[0]).sort()).toEqual(owners.map((o) => o.email).sort());
    for (const owner of owners) {
      const message = messages.find((m) => m.to.includes(owner.email));
      for (const reference of owner.references) expect(message?.text).toContain(reference);
      // References are numbered per tenant: the other tenant's overdue ones must not appear.
      const others = owners
        .filter((o) => o.tenant_id !== owner.tenant_id)
        .flatMap((o) => o.references);
      for (const reference of others.filter((r) => !owner.references.includes(r))) {
        expect(message?.text).not.toContain(`${reference}:`);
      }
    }

    // A second run the same day finds the per-owner jobs already done: no new emails.
    await enqueue(
      QUEUES.reminders,
      { kind: 'fan-out' },
      `reminders-fan-out-again-${String(Date.now())}`,
    );
    await delay(2_000);
    expect(await mailpit.messages()).toHaveLength(owners.length);
  });

  it("counts the owner's overdue actions, and sends nothing once none is overdue", async () => {
    await mailpit.clear();
    const [owner] = await f.sql<{ id: string; email: string }>(
      `SELECT u.id, u.email FROM users u
        WHERE u.tenant_id = $1 AND NOT EXISTS (
          SELECT 1 FROM corrective_actions a
           WHERE a.owner_id = u.id AND a.status IN ('open', 'in_progress') AND a.due_date < $2::date)
        ORDER BY u.email LIMIT 1`,
      [ALDER, today],
    );
    const auth = await f.auth('manager@alder.example');
    const incident = (
      await f
        .http()
        .post('/api/v1/incidents')
        .set('Authorization', auth)
        .send({
          site_id: site,
          title: 'Fire door wedged open',
          description: 'Found during the evening walk-round.',
          severity: 'medium',
          occurred_at: new Date(Date.now() - 60_000).toISOString(),
        })
        .expect(201)
    ).body as IncidentDto;
    await f
      .http()
      .post(`/api/v1/incidents/${incident.id}/transitions`)
      .set('Authorization', auth)
      .send({ to: 'investigating', version: incident.version })
      .expect(200);
    const addAction = async (title: string, dueDate: string) =>
      (
        await f
          .http()
          .post(`/api/v1/incidents/${incident.id}/actions`)
          .set('Authorization', auth)
          .send({ title, owner_id: owner?.id, due_date: dueDate })
          .expect(201)
      ).body as { id: string; version: number };
    const reschedule = (action: { id: string; version: number }) =>
      f
        .http()
        .patch(`/api/v1/actions/${action.id}`)
        .set('Authorization', auth)
        .send({ version: action.version, due_date: '2099-01-01' })
        .expect(200);
    const wedge = await addAction('Remove the wedge', '2026-01-05');
    const sign = await addAction('Put up a "keep closed" sign', '2026-01-09');

    const email = { kind: 'email', tenantId: ALDER, ownerId: owner?.id, day: today };
    const send = async (label: string) => {
      const jobId = `reminder-${label}-${String(Date.now())}`;
      await enqueue(QUEUES.reminders, email, jobId);
      return resultOf(QUEUES.reminders, jobId);
    };

    expect(await send('two')).toEqual({ sent: true });
    const [both] = await mailpit.messages();
    expect(both?.to).toEqual([owner?.email]);
    expect(both?.subject).toBe('2 corrective actions are overdue');
    // Oldest first, as plain text: the quotes in the title arrive as typed.
    const text = both?.text ?? '';
    const wedgeLine = text.indexOf(`- ${incident.reference}: Remove the wedge (due 2026-01-05)`);
    const signLine = text.indexOf(
      `- ${incident.reference}: Put up a "keep closed" sign (due 2026-01-09)`,
    );
    expect(wedgeLine).toBeGreaterThan(-1);
    expect(signLine).toBeGreaterThan(wedgeLine);

    await reschedule(wedge);
    expect(await send('one')).toEqual({ sent: true });
    expect((await mailpit.messages())[1]?.subject).toBe('1 corrective action is overdue');

    // Rescheduled before the reminder went out: the job finds nothing overdue and sends nothing.
    await reschedule(sign);
    expect(await send('none')).toEqual({ sent: false });
    expect(await mailpit.messages()).toHaveLength(2);
  });
});

describe('export-csv', () => {
  async function requestExport(as: string, filters: Record<string, unknown> = {}) {
    return f
      .http()
      .post('/api/v1/exports/incidents')
      .set('Authorization', await f.auth(as))
      .send(filters);
  }
  async function statusOf(id: string, as: string) {
    return f
      .http()
      .get(`/api/v1/exports/${id}`)
      .set('Authorization', await f.auth(as));
  }
  async function completed(id: string, as: string): Promise<ExportStatusDto> {
    return until(async () => {
      const status = (await statusOf(id, as)).body as ExportStatusDto;
      return status.status === 'completed' ? status : undefined;
    });
  }

  it("runs in the worker and delivers exactly the tenant's incidents, formulas neutralized", async () => {
    const evil = (
      await f
        .http()
        .post('/api/v1/incidents')
        .set('Authorization', await f.auth('reporter@alder.example'))
        .send({
          site_id: site,
          title: '=HYPERLINK("http://evil.example","open")',
          description: 'A title written as a spreadsheet formula.',
          severity: 'low',
          occurred_at: new Date(Date.now() - 60_000).toISOString(),
        })
        .expect(201)
    ).body as IncidentDto;

    const accepted = await requestExport('admin@alder.example');
    expect(accepted.status).toBe(202);
    expect(accepted.body).toMatchObject({ status: 'queued', progress: 0 });
    const { id } = accepted.body as ExportStatusDto;

    const done = await completed(id, 'admin@alder.example');
    expect(done).toMatchObject({ status: 'completed', progress: 100, truncated: false });

    const csv = await (await fetch(done.url ?? '')).text();
    const lines = csv.replace(BOM, '').trimEnd().split(CRLF);
    expect(lines[0]).toBe(
      'reference,title,severity,status,site,occurred_at,reported_by,assigned_to,created_at,closed_at',
    );
    expect(lines).toHaveLength((done.rows ?? 0) + 1);
    const alder = (
      await f.sql<{ reference: string }>('SELECT reference FROM incidents WHERE tenant_id = $1', [
        ALDER,
      ])
    ).map((row) => row.reference);
    expect(
      lines
        .slice(1)
        .map((line) => line.split(',')[0])
        .sort(),
    ).toEqual([...alder].sort());
    expect(csv).toContain(`${evil.reference},"'=HYPERLINK(""http://evil.example"",""open"")"`);
    expect(await f.storage?.keys(EXPORTS_BUCKET, `${ALDER}/exports/`)).toContain(
      `${ALDER}/exports/${id}.csv`,
    );

    const audit = await f.sql<{ action: string; actor_id: string; request_id: string }>(
      'SELECT action, actor_id, request_id FROM audit_log WHERE entity_id = $1 ORDER BY id',
      [id],
    );
    expect(audit.map((a) => a.action)).toEqual(['export.requested', 'export.created']);
    expect(new Set(audit.map((a) => a.actor_id))).toEqual(
      new Set([f.caller('admin@alder.example').userId]),
    );
    expect(audit[0]?.request_id).toBe(audit[1]?.request_id);
  });

  it('applies the filters', async () => {
    const { id } = (await requestExport('manager@birch.example', { status: ['closed'] }))
      .body as ExportStatusDto;
    const done = await completed(id, 'manager@birch.example');
    const [{ count } = { count: 0 }] = await f.sql<{ count: number }>(
      `SELECT count(*)::int AS count FROM incidents WHERE tenant_id = $1 AND status = 'closed'`,
      [BIRCH],
    );
    expect(done.rows).toBe(count);
  });

  it('is visible only to whoever requested it: other users and tenants get 404', async () => {
    const { id } = (await requestExport('admin@birch.example')).body as ExportStatusDto;
    await completed(id, 'admin@birch.example');

    expect((await statusOf(id, 'manager@birch.example')).status).toBe(404);
    expect((await statusOf(id, 'admin@alder.example')).status).toBe(404);
    expect(
      (await statusOf('00000000-0000-4000-8000-000000000000', 'admin@birch.example')).status,
    ).toBe(404);
  });

  it.each(['reporter@alder.example', 'viewer@alder.example'])('is not open to %s', async (as) => {
    expect((await requestExport(as)).status).toBe(403);
  });

  it('hands out URLs that expire, and a fresh one on every read', async () => {
    const { id } = (await requestExport('manager@alder.example')).body as ExportStatusDto;
    const first = await completed(id, 'manager@alder.example');
    expect((await fetch(first.url ?? '')).status).toBe(200);
    await delay(4_000);
    expect((await fetch(first.url ?? '')).status).toBe(403);

    const again = (await statusOf(id, 'manager@alder.example')).body as ExportStatusDto;
    expect(again.url).not.toBe(first.url);
    expect((await fetch(again.url ?? '')).status).toBe(200);
  });

  it('has its own, stricter rate limit per user, with Retry-After', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 3; i += 1)
      statuses.push((await requestExport('admin@birch.example')).status);
    const limited = await requestExport('admin@birch.example');

    // One of this user's three was already spent above.
    expect(statuses).toEqual([202, 202, 429]);
    expect(limited.status).toBe(429);
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
  });
});

describe('maintenance', () => {
  it('purges idempotency keys older than a day, in every tenant', async () => {
    for (const tenant of [ALDER, BIRCH]) {
      await f.sql(
        `INSERT INTO idempotency_keys (tenant_id, key, request_hash, response, created_at)
         VALUES ($1, 'stale', repeat('a', 64), '{}', now() - interval '2 days'),
                ($1, 'fresh', repeat('b', 64), '{}', now())`,
        [tenant],
      );
    }
    await enqueue(QUEUES.maintenance, { kind: 'fan-out' }, `maintenance-${String(Date.now())}`);

    const left = await until(async () => {
      const keys = await f.sql<{ key: string }>(
        `SELECT key FROM idempotency_keys WHERE key IN ('stale', 'fresh') ORDER BY tenant_id`,
      );
      return keys.length === 2 ? keys : undefined;
    });
    expect(left.map((k) => k.key)).toEqual(['fresh', 'fresh']);
  });
});
