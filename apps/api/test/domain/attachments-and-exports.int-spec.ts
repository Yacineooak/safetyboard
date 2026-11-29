import { problemDetailsSchema, problemTypeUri } from '@safetyboard/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { AttachmentDto } from '../../src/attachments/attachments.schemas.js';
import { MAX_ATTACHMENT_BYTES } from '../../src/attachments/file-checks.js';
import { BOM } from '../../src/exports/csv.js';
import type { ExportDto } from '../../src/exports/exports.schemas.js';
import type { IncidentDto } from '../../src/incidents/incidents.schemas.js';
import { ALDER, BIRCH, startDomainApp, type DomainFixture } from '../support/domain-app.js';
import { withClient } from '../support/postgres.js';
import { ATTACHMENTS_BUCKET, EXPORTS_BUCKET } from '../support/storage.js';

/*
 * Attachments and CSV exports end to end: PostgreSQL as safetyboard_app and RustFS (the
 * compose image) through the AWS SDK. Download URLs live 2 seconds here, so expiry is tested
 * for real; exports are limited to 3 per user and window.
 */

const CRLF = String.fromCharCode(13, 10);

let f: DomainFixture;
let site: string;

const MANAGER = 'manager@alder.example';
const ADMIN = 'admin@alder.example';
const REPORTER = 'reporter@alder.example';
const REPORTER2 = 'reporter2@alder.example';
const VIEWER = 'viewer@alder.example';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 1, 2, 3]);
const PDF = Buffer.from('%PDF-1.7\n1 0 obj << >> endobj\n%%EOF\n', 'latin1');
const HTML = Buffer.from('<!doctype html><script>fetch("/steal")</script>', 'utf8');

const problem = (body: unknown) => problemDetailsSchema.parse(body);
const storage = () => {
  if (f.storage === undefined) throw new Error('this suite starts RustFS');
  return f.storage;
};
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function incident(as = REPORTER): Promise<IncidentDto> {
  const response = await f
    .http()
    .post('/api/v1/incidents')
    .set('Authorization', await f.auth(as))
    .send({
      site_id: site,
      title: 'Cracked guard on the band saw',
      description: 'Photographed during the morning walk.',
      severity: 'medium',
      occurred_at: new Date(Date.now() - 60_000).toISOString(),
    })
    .expect(201);
  return response.body as IncidentDto;
}

async function upload(
  incidentId: string,
  content: Buffer,
  filename: string,
  as = REPORTER,
  contentType = 'application/octet-stream',
) {
  return f
    .http()
    .post(`/api/v1/incidents/${incidentId}/attachments`)
    .set('Authorization', await f.auth(as))
    .attach('file', content, { filename, contentType });
}

const storedKeys = (incidentId: string) =>
  storage().keys(ATTACHMENTS_BUCKET, `${ALDER}/incidents/${incidentId}/`);

beforeAll(async () => {
  f = await startDomainApp({
    storage: true,
    env: {
      ATTACHMENT_URL_TTL_SECONDS: '2',
      EXPORT_URL_TTL_SECONDS: '2',
      RATE_LIMIT_EXPORT_MAX_REQUESTS: '3',
    },
  });
  const [row] = await f.sql<{ id: string }>(
    'SELECT id FROM sites WHERE tenant_id = $1 ORDER BY name LIMIT 1',
    [ALDER],
  );
  site = row?.id ?? '';
}, 240_000);

afterAll(async () => {
  await f.close();
});

describe('uploading attachments', () => {
  it('stores a file under a random, tenant-prefixed key, records it and audits it', async () => {
    const { id } = await incident();
    const response = await upload(id, PNG, 'bay 3.png');

    expect(response.status, JSON.stringify(response.body)).toBe(201);
    const attachment = response.body as AttachmentDto;
    expect(attachment).toMatchObject({
      incident_id: id,
      filename: 'bay 3.png',
      content_type: 'image/png',
      size_bytes: PNG.length,
      uploaded_by: f.caller(REPORTER).userId,
    });

    const [row] = await f.sql<{ object_key: string }>(
      'SELECT object_key FROM attachments WHERE id = $1',
      [attachment.id],
    );
    expect(row?.object_key).toMatch(
      new RegExp(
        `^${ALDER}/incidents/${id}/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$`,
      ),
    );
    expect(row?.object_key).not.toContain('bay');
    expect(await storage().read(ATTACHMENTS_BUCKET, row?.object_key ?? '')).toEqual(PNG);

    const [audit] = await f.sql<{ action: string; diff: unknown }>(
      'SELECT action, diff FROM audit_log WHERE entity_id = $1',
      [attachment.id],
    );
    expect(audit).toEqual({
      action: 'attachment.created',
      diff: {
        created: { filename: 'bay 3.png', content_type: 'image/png', size_bytes: PNG.length },
        incident_id: id,
      },
    });
  });

  it('judges the type by content, never by the declared type', async () => {
    const { id } = await incident();
    const response = await upload(id, PDF, 'scan', REPORTER, 'image/png');
    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({ content_type: 'application/pdf', filename: 'scan.pdf' });
  });

  it.each<[string, Buffer, string, string]>([
    ['HTML disguised as a PNG', HTML, 'photo.png', 'image/png'],
    ['a PNG named as a PDF', PNG, 'invoice.pdf', 'application/pdf'],
    ['a PNG with a double extension', PNG, 'photo.png.exe', 'image/png'],
  ])('refuses %s with 415 and stores nothing', async (_label, content, name, declared) => {
    const { id } = await incident();
    const response = await upload(id, content, name, REPORTER, declared);

    expect(response.status).toBe(415);
    expect(problem(response.body).type).toBe(problemTypeUri('unsupported-media-type'));
    expect(await storedKeys(id)).toEqual([]);
  });

  it('accepts exactly 10 MiB and refuses one byte more with 413, storing nothing', async () => {
    const { id } = await incident();
    const atLimit = Buffer.alloc(MAX_ATTACHMENT_BYTES);
    PNG.copy(atLimit);
    const overLimit = Buffer.concat([atLimit, Buffer.from([0])]);

    expect((await upload(id, atLimit, 'large.png')).status).toBe(201);
    const refused = await upload(id, overLimit, 'larger.png');
    expect(refused.status).toBe(413);
    expect(problem(refused.body).type).toBe(problemTypeUri('payload-too-large'));
    expect(await storedKeys(id)).toHaveLength(1);
  });

  it('refuses an empty file, extra form fields and a body without a file', async () => {
    const { id } = await incident();
    const auth = await f.auth(REPORTER);
    const empty = await upload(id, Buffer.alloc(0), 'empty.png');
    const extraField = await f
      .http()
      .post(`/api/v1/incidents/${id}/attachments`)
      .set('Authorization', auth)
      .field('note', 'hello')
      .attach('file', PNG, 'photo.png');
    const noFile = await f
      .http()
      .post(`/api/v1/incidents/${id}/attachments`)
      .set('Authorization', auth)
      .send({ file: 'not a file' });

    expect([empty.status, extraField.status, noFile.status]).toEqual([400, 400, 400]);
    expect(await storedKeys(id)).toEqual([]);
  });

  it('follows the edit rule: own incident for reporters, any for managers, none for viewers', async () => {
    const theirs = await incident(REPORTER2);

    expect((await upload(theirs.id, PNG, 'x.png', VIEWER)).status).toBe(403);
    expect((await upload(theirs.id, PNG, 'x.png', REPORTER)).status).toBe(403);
    expect(await storedKeys(theirs.id)).toEqual([]);
    expect((await upload(theirs.id, PNG, 'x.png', MANAGER)).status).toBe(201);
  });

  it('deletes the stored file again when the incident closes during the upload', async () => {
    const { id } = await incident(MANAGER);
    const response = await withClient(f.db.superuserUrl, async (client) => {
      // Close the incident in a transaction that holds its row lock: the upload's first
      // check still sees it open, its final locked check waits, then sees it closed.
      await client.query('BEGIN');
      await client.query(
        `UPDATE incidents SET status = 'closed', closed_at = now() WHERE id = $1`,
        [id],
      );
      const pending = upload(id, PNG, 'race.png', MANAGER);
      for (let attempt = 0; attempt < 100; attempt += 1) {
        const [waiting] = await f.sql<{ count: number }>(
          `SELECT count(*)::int AS count FROM pg_stat_activity
            WHERE wait_event_type = 'Lock' AND usename = 'safetyboard_app'`,
        );
        if ((waiting?.count ?? 0) > 0) break;
        await delay(50);
      }
      await client.query('COMMIT');
      return pending;
    });

    expect(response.status).toBe(409);
    expect(await storedKeys(id)).toEqual([]);
    expect(await f.sql('SELECT id FROM attachments WHERE incident_id = $1', [id])).toEqual([]);
  });

  it('refuses files for a closed incident with 409', async () => {
    let current: { id: string; version: number } = await incident(MANAGER);
    const auth = await f.auth(MANAGER);
    for (const to of ['investigating', 'corrective_action', 'closed']) {
      current = (
        await f
          .http()
          .post(`/api/v1/incidents/${current.id}/transitions`)
          .set('Authorization', auth)
          .send({ to, version: current.version })
          .expect(200)
      ).body as { id: string; version: number };
    }
    const response = await upload(current.id, PNG, 'late.png', MANAGER);
    expect(response.status).toBe(409);
    expect(await storedKeys(current.id)).toEqual([]);
  });
});

describe('downloading attachments', () => {
  it('lists them, and hands out a URL that downloads the file with its name and type', async () => {
    const { id } = await incident();
    const attachment = (await upload(id, PDF, 'Plan d’évacuation.pdf')).body as AttachmentDto;
    expect(attachment.filename).toBe('Plan d’évacuation.pdf');
    const auth = await f.auth(VIEWER);

    const list = await f
      .http()
      .get(`/api/v1/incidents/${id}/attachments`)
      .set('Authorization', auth)
      .expect(200);
    expect((list.body as { items: AttachmentDto[] }).items.map((a) => a.id)).toEqual([
      attachment.id,
    ]);

    const download = await f
      .http()
      .get(`/api/v1/attachments/${attachment.id}/download`)
      .set('Authorization', auth)
      .expect(200);
    const { url } = download.body as { url: string };
    expect(url.startsWith(storage().endpoint)).toBe(true);

    const file = await fetch(url);
    expect(file.status).toBe(200);
    expect(Buffer.from(await file.arrayBuffer())).toEqual(PDF);
    expect(file.headers.get('content-type')).toBe('application/pdf');
    expect(file.headers.get('content-disposition')).toContain('attachment;');
    expect(file.headers.get('content-disposition')).toContain(
      "filename*=UTF-8''Plan%20d%E2%80%99%C3%A9vacuation.pdf",
    );
  });

  it('refuses a download URL once it has expired', async () => {
    const { id } = await incident();
    const attachment = (await upload(id, PNG, 'expiring.png')).body as AttachmentDto;
    const { url } = (
      await f
        .http()
        .get(`/api/v1/attachments/${attachment.id}/download`)
        .set('Authorization', await f.auth(VIEWER))
        .expect(200)
    ).body as { url: string };

    expect((await fetch(url)).status).toBe(200);
    await delay(3_500);
    const expired = await fetch(url);
    expect(expired.status).toBe(403);
    expect(await expired.text()).not.toContain('\u0089PNG');
  });

  it('refuses a URL whose signature was tampered with', async () => {
    const { id } = await incident();
    const attachment = (await upload(id, PNG, 'signed.png')).body as AttachmentDto;
    const { url } = (
      await f
        .http()
        .get(`/api/v1/attachments/${attachment.id}/download`)
        .set('Authorization', await f.auth(VIEWER))
        .expect(200)
    ).body as { url: string };
    const tampered = new URL(url);
    tampered.searchParams.set('response-content-type', 'text/html');

    expect((await fetch(tampered)).status).toBe(403);
  });

  it("keeps another tenant out of the incident's attachments", async () => {
    const { id } = await incident();
    const attachment = (await upload(id, PNG, 'private.png')).body as AttachmentDto;
    const birch = await f.auth('admin@birch.example');

    await f
      .http()
      .get(`/api/v1/incidents/${id}/attachments`)
      .set('Authorization', birch)
      .expect(404);
    await f
      .http()
      .get(`/api/v1/attachments/${attachment.id}/download`)
      .set('Authorization', birch)
      .expect(404);
    expect((await upload(id, PNG, 'intruder.png', 'admin@birch.example')).status).toBe(404);
  });

  it('shows uploads on the incident timeline', async () => {
    const { id } = await incident();
    await upload(id, PNG, 'timeline.png');
    const timeline = await f
      .http()
      .get(`/api/v1/incidents/${id}/timeline`)
      .set('Authorization', await f.auth(VIEWER))
      .expect(200);
    expect((timeline.body as { items: { action: string }[] }).items.map((i) => i.action)).toEqual([
      'incident.created',
      'attachment.created',
    ]);
  });
});

describe('CSV export', () => {
  async function exportAs(as: string, filters: Record<string, unknown> = {}) {
    return f
      .http()
      .post('/api/v1/exports/incidents')
      .set('Authorization', await f.auth(as))
      .send(filters);
  }

  it("writes exactly the tenant's incidents, neutralizes formulas, and audits the export", async () => {
    await incident();
    const evil = (
      await f
        .http()
        .post('/api/v1/incidents')
        .set('Authorization', await f.auth(REPORTER))
        .send({
          site_id: site,
          title: '=HYPERLINK("http://evil.example","open")',
          description: 'A title written as a spreadsheet formula.',
          severity: 'low',
          occurred_at: new Date(Date.now() - 60_000).toISOString(),
        })
        .expect(201)
    ).body as IncidentDto;

    const response = await exportAs(ADMIN);
    expect(response.status, JSON.stringify(response.body)).toBe(201);
    const exported = response.body as ExportDto;

    const csv = await (await fetch(exported.url)).text();
    const lines = csv.replace(BOM, '').trimEnd().split(CRLF);
    expect(lines[0]).toBe(
      'reference,title,severity,status,site,occurred_at,reported_by,assigned_to,created_at,closed_at',
    );
    expect(lines).toHaveLength(exported.rows + 1);

    const references = lines.slice(1).map((line) => line.split(',')[0]);
    const alder = (
      await f.sql<{ reference: string }>('SELECT reference FROM incidents WHERE tenant_id = $1', [
        ALDER,
      ])
    ).map((row) => row.reference);
    expect([...references].sort()).toEqual([...alder].sort());
    expect(csv).toContain(`${evil.reference},"'=HYPERLINK(""http://evil.example"",""open"")"`);

    expect(await storage().keys(EXPORTS_BUCKET, `${ALDER}/exports/`)).toContain(
      `${ALDER}/exports/${exported.id}.csv`,
    );
    const [audit] = await f.sql<{ action: string; diff: { rows: number } }>(
      'SELECT action, diff FROM audit_log WHERE entity_id = $1',
      [exported.id],
    );
    expect(audit).toMatchObject({ action: 'export.created', diff: { rows: exported.rows } });
  });

  it('applies the filters and keeps the tenants apart', async () => {
    const closed = await exportAs(ADMIN, { status: ['closed'] });
    const [{ count } = { count: 0 }] = await f.sql<{ count: number }>(
      `SELECT count(*)::int AS count FROM incidents WHERE tenant_id = $1 AND status = 'closed'`,
      [ALDER],
    );
    expect((closed.body as ExportDto).rows).toBe(count);

    const birch = await exportAs('admin@birch.example');
    const csv = await (await fetch((birch.body as ExportDto).url)).text();
    const exportedIds = csv
      .replace(BOM, '')
      .trimEnd()
      .split(CRLF)
      .slice(1)
      .map((line) => line.split(',')[0]);
    const birchReferences = (
      await f.sql<{ reference: string }>('SELECT reference FROM incidents WHERE tenant_id = $1', [
        BIRCH,
      ])
    ).map((row) => row.reference);
    expect([...exportedIds].sort()).toEqual([...birchReferences].sort());
    expect(csv).not.toContain('Cracked guard on the band saw');
    expect(await storage().keys(EXPORTS_BUCKET, `${BIRCH}/exports/`)).toHaveLength(1);
  });

  it.each([REPORTER, VIEWER])('is not open to %s', async (as) => {
    expect((await exportAs(as)).status).toBe(403);
  });

  it('rejects unknown filters with 400', async () => {
    const response = await exportAs(MANAGER, { tenant_id: BIRCH });
    expect(response.status).toBe(400);
  });

  it('has its own, stricter rate limit per user, with Retry-After', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 3; i += 1) statuses.push((await exportAs('manager@birch.example')).status);
    const limited = await exportAs('manager@birch.example');

    expect(statuses).toEqual([201, 201, 201]);
    expect(limited.status).toBe(429);
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
    // Other routes are unaffected for the same user.
    await f
      .http()
      .get('/api/v1/incidents')
      .set('Authorization', await f.auth('manager@birch.example'))
      .expect(200);
  });

  it('hands out a URL that expires', async () => {
    const { url } = (await exportAs(MANAGER)).body as ExportDto;
    expect((await fetch(url)).status).toBe(200);
    await delay(3_500);
    expect((await fetch(url)).status).toBe(403);
  });
});

// Last: it stops the object store for the rest of this file.
describe('when the object store is down', () => {
  it('answers uploads with 503 and records nothing', async () => {
    const { id } = await incident();
    await storage().container.stop();

    const response = await upload(id, PNG, 'offline.png');
    expect(response.status).toBe(503);
    expect(problem(response.body).detail).toBe('File storage is temporarily unavailable.');
    const rows = await f.sql('SELECT id FROM attachments WHERE incident_id = $1', [id]);
    expect(rows).toEqual([]);
  });
});
