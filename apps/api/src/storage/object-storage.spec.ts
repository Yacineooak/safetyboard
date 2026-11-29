import { describe, expect, it } from 'vitest';

import { parseEnv } from '../config/env.js';
import { contentDisposition, ObjectStorage } from './object-storage.js';

const config = parseEnv({
  DATABASE_URL: 'postgres://app@127.0.0.1:5439/safetyboard',
  REDIS_URL: 'redis://127.0.0.1:6390',
  AUTH_ISSUER: 'http://localhost:8080/realms/safetyboard',
  S3_ENDPOINT: 'http://storage:9000',
  S3_PUBLIC_ENDPOINT: 'http://localhost:9000',
  S3_ACCESS_KEY_ID: 'demo-only-access',
  S3_SECRET_ACCESS_KEY: 'demo-only-secret',
});

describe('contentDisposition', () => {
  it('names the download, with a UTF-8 form for non-ASCII names', () => {
    expect(contentDisposition('scan.pdf')).toBe(
      `attachment; filename="scan.pdf"; filename*=UTF-8''scan.pdf`,
    );
    expect(contentDisposition('Café "plan".pdf')).toBe(
      `attachment; filename="Caf_ _plan_.pdf"; filename*=UTF-8''Caf%C3%A9%20%22plan%22.pdf`,
    );
  });
});

describe('presigned downloads', () => {
  it('are signed for the public endpoint, for one object, with a lifetime and a forced download', async () => {
    const storage = new ObjectStorage(config);
    const before = Date.now();
    const { url, expiresAt } = await storage.presignDownload(
      'safetyboard-attachments',
      'tenant/x/y',
      {
        filename: 'scan.pdf',
        contentType: 'application/pdf',
        ttlSeconds: 120,
      },
    );
    storage.onModuleDestroy();

    const parsed = new URL(url);
    expect(parsed.origin).toBe('http://localhost:9000');
    expect(parsed.pathname).toBe('/safetyboard-attachments/tenant/x/y');
    expect(parsed.searchParams.get('X-Amz-Expires')).toBe('120');
    expect(parsed.searchParams.get('response-content-type')).toBe('application/pdf');
    expect(parsed.searchParams.get('response-content-disposition')).toContain('attachment;');
    expect(parsed.searchParams.get('X-Amz-Signature')).toMatch(/^[0-9a-f]{64}$/);
    expect(url).not.toContain('demo-only-secret');
    expect(expiresAt.getTime() - before).toBeGreaterThanOrEqual(119_000);
    expect(expiresAt.getTime() - before).toBeLessThanOrEqual(121_000);
  });
});
