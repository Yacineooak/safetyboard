import { readFile } from 'node:fs/promises';

import { expect, type Page, test } from '@playwright/test';

import { reportIncident, signedInPage, signIn, unique, USERS } from '../support/session';

/** A 1×1 transparent PNG. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);
const PDF = Buffer.from('%PDF-1.4\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n');

async function attach(page: Page, name: string, mimeType: string, buffer: Buffer) {
  await page.getByLabel('Attach a file').setInputFiles({ name, mimeType, buffer });
}

/*
 * The upload rules (ADR-0007) as a user meets them: the browser checks type and size first,
 * the API sniffs the content and refuses what lies about itself, and downloads go through
 * short-lived links.
 */
test.describe('attachments', () => {
  let page: Page;
  let incidentId: string;

  test.beforeEach(async ({ page: fresh }) => {
    page = fresh;
    await signIn(page, USERS.alderManager);
    incidentId = (await reportIncident(page, unique('Upload rules'), 'Medium')).id;
  });

  test('a photo and a PDF are attached, listed and downloaded', async () => {
    await attach(page, 'scene.png', 'image/png', PNG);
    await expect(page.getByText('Attached scene.png')).toBeVisible();
    await attach(page, 'report.pdf', 'application/pdf', PDF);
    await expect(page.getByText('Attached report.pdf')).toBeVisible();

    const files = page.getByRole('region', { name: 'Attachments' });
    await expect(files.getByText('scene.png')).toBeVisible();
    await expect(files.getByText(/PNG image · \d+ B · Lukas Brandt/)).toBeVisible();

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      files.getByRole('button', { name: 'Download scene.png' }).click(),
    ]);
    expect(download.suggestedFilename()).toBe('scene.png');
    expect(await readFile(await download.path())).toEqual(PNG);

    // The timeline records the uploads.
    await expect(
      page.getByRole('region', { name: 'Timeline' }).getByText('attached scene.png'),
    ).toBeVisible();
  });

  test('the API refuses files whose content is not what they claim', async () => {
    // HTML named as a PNG: the content is sniffed, the name and type are ignored.
    await attach(
      page,
      'photo.png',
      'image/png',
      Buffer.from('<html><script>alert(1)</script></html>'),
    );
    await expect(page.getByText('Could not attach photo.png')).toBeVisible();
    // A real PNG named as a PDF: the extension contradicts the content.
    await attach(page, 'invoice.pdf', 'application/pdf', PNG);
    await expect(page.getByText('Could not attach invoice.pdf')).toBeVisible();

    await page.reload();
    await expect(
      page.getByRole('region', { name: 'Attachments' }).getByText('No files attached'),
    ).toBeVisible();
  });

  test('a file of exactly the 10 MiB limit goes through the BFF whole', async () => {
    // With the form's own bytes the request is larger than 10 MiB: nothing on the way may cut
    // it short (the Next.js proxy once buffered and truncated bodies at that size).
    const limit = Buffer.concat([PNG, Buffer.alloc(10 * 1_024 * 1_024 - PNG.length)]);
    await attach(page, 'limit.png', 'image/png', limit);
    await expect(page.getByText('Attached limit.png')).toBeVisible();
    await expect(
      page.getByRole('region', { name: 'Attachments' }).getByText(/PNG image · 10.0 MB/),
    ).toBeVisible();
  });

  test('the browser stops oversized and unsupported files before uploading them', async () => {
    const uploads: string[] = [];
    page.on('request', (request) => {
      if (
        request.url().includes(`/api/v1/incidents/${incidentId}/attachments`) &&
        request.method() === 'POST'
      ) {
        uploads.push(request.url());
      }
    });
    await attach(
      page,
      'huge.png',
      'image/png',
      Buffer.concat([PNG, Buffer.alloc(11 * 1_024 * 1_024)]),
    );
    await expect(page.getByText(/the limit is 10 MB/)).toBeVisible();
    await attach(page, 'setup.exe', 'application/x-msdownload', Buffer.from('MZ'));
    await expect(page.getByText('Only PNG, JPEG and PDF files can be attached.')).toBeVisible();
    expect(uploads).toEqual([]);
  });
});

test('viewers cannot attach files', async ({ page, browser }) => {
  const manager = await signedInPage(browser, USERS.alderManager);
  const { id } = await reportIncident(manager, unique('Viewer upload probe'), 'Low');
  await signIn(page, USERS.alderViewer, `/incidents/${id}`);
  await expect(page.getByRole('region', { name: 'Attachments' })).toBeVisible();
  await expect(page.getByText('Attach a file')).toHaveCount(0);
});
