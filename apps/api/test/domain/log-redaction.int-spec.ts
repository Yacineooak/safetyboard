import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { AttachmentDto } from '../../src/attachments/attachments.schemas.js';
import type { IncidentDto } from '../../src/incidents/incidents.schemas.js';
import { ALDER, startDomainApp, type DomainFixture } from '../support/domain-app.js';

/*
 * What the logs keep of a real session: PostgreSQL, RustFS and the whole request pipeline,
 * with every log line captured. The logs may say that requests happened, never what they
 * carried: no titles or descriptions, no file names, no emails, no tokens, no signed URLs.
 */

const logs: Record<string, unknown>[] = [];
let f: DomainFixture;
let site: string;

const MANAGER = 'manager@alder.example';
const TITLE = 'Leak probe: guard rail loose near bay 7';
const DESCRIPTION = 'Seen by priya.raman@alder.example during the night shift.';
const FILE_NAME = 'Leak-probe-confidential-photo.png';
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 1, 2, 3]);

// Captured logs are written asynchronously; give them a moment before reading.
const settle = () => new Promise((resolve) => setTimeout(resolve, 200));

beforeAll(async () => {
  // The first app of this file, so its logger is the one that writes to `logs`.
  f = await startDomainApp({ storage: true, logs });
  const [row] = await f.sql<{ id: string }>(
    'SELECT id FROM sites WHERE tenant_id = $1 ORDER BY name LIMIT 1',
    [ALDER],
  );
  site = row?.id ?? '';
}, 240_000);

afterAll(async () => {
  await f.close();
});

describe('log redaction', () => {
  it('logs that requests happened, never what they carried', async () => {
    const auth = await f.auth(MANAGER);
    const created = await f
      .http()
      .post('/api/v1/incidents')
      .set('Authorization', auth)
      .set('X-Request-Id', 'redaction-create')
      .send({
        site_id: site,
        title: TITLE,
        description: DESCRIPTION,
        severity: 'low',
        occurred_at: new Date(Date.now() - 60_000).toISOString(),
      })
      .expect(201);
    const incident = created.body as IncidentDto;

    const uploaded = await f
      .http()
      .post(`/api/v1/incidents/${incident.id}/attachments`)
      .set('Authorization', auth)
      .attach('file', PNG, { filename: FILE_NAME, contentType: 'image/png' })
      .expect(201);
    const attachment = uploaded.body as AttachmentDto;

    const download = await f
      .http()
      .get(`/api/v1/attachments/${attachment.id}/download`)
      .set('Authorization', auth)
      .expect(200);
    const signedUrl = (download.body as { url: string }).url;
    expect(signedUrl).toContain('X-Amz-Signature=');

    // Refusals echo input in their responses, never in the logs.
    await f
      .http()
      .post('/api/v1/incidents')
      .set('Authorization', auth)
      .send({ site_id: site, title: TITLE, severity: 'not-a-severity' })
      .expect(400);
    await f
      .http()
      .get(`/api/v1/incidents?q=${encodeURIComponent(TITLE)}`)
      .set('Authorization', auth)
      .expect(200);
    await settle();

    // The session is in the logs...
    const requests = logs.filter((entry) => 'req' in entry);
    expect(requests.length).toBeGreaterThanOrEqual(5);
    expect(logs.find((entry) => entry.request_id === 'redaction-create')).toMatchObject({
      req: { method: 'POST', path: '/api/v1/incidents' },
      res: { status: 201 },
    });

    // ...and none of its content.
    const everything = JSON.stringify(logs);
    for (const secret of [
      TITLE,
      'guard rail',
      DESCRIPTION,
      'priya.raman@alder.example',
      FILE_NAME,
      'Leak-probe',
      auth.replace('Bearer ', ''),
      'X-Amz-Signature',
      signedUrl,
    ]) {
      expect(everything).not.toContain(secret);
    }
  });
});
