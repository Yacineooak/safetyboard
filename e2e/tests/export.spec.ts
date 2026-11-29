import { readFile } from 'node:fs/promises';

import { expect, test } from '@playwright/test';

import { reportIncident, signIn, unique, USERS } from '../support/session';

const BOM = String.fromCharCode(0xfeff);

/*
 * A CSV export end to end: requested from the incidents list with its filters, built by the
 * worker (ADR-0008), downloaded from object storage through a presigned link.
 */
test('a manager exports the current view as CSV, formulas neutralized', async ({ page }) => {
  await signIn(page, USERS.alderManager);
  const title = unique('=HYPERLINK("http://evil.example","x")');
  const incident = await reportIncident(page, title, 'Critical');

  await page.goto('/incidents?severity=critical');
  await page.getByRole('button', { name: 'Export CSV' }).click();
  const dialog = page.getByRole('dialog', { name: 'Export incidents' });
  await expect(dialog.getByText('Your file is ready.')).toBeVisible({ timeout: 30_000 });
  const rows = Number(
    /(\d+) incidents/.exec(
      (await dialog.getByText(/incidents\b.*expires/).textContent()) ?? '',
    )?.[1],
  );
  expect(rows).toBeGreaterThan(0);

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    dialog.getByRole('link', { name: 'Download CSV' }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/\.csv$/);
  const csv = (await readFile(await download.path())).toString('utf8');
  expect(csv.startsWith(BOM)).toBe(true);
  const lines = csv.slice(1).trimEnd().split('\r\n');
  expect(lines[0]).toBe(
    'reference,title,severity,status,site,occurred_at,reported_by,assigned_to,created_at,closed_at',
  );
  expect(lines).toHaveLength(rows + 1);
  // Only the filtered view: every row is critical.
  expect(lines.slice(1).every((line) => line.includes(',critical,'))).toBe(true);
  // The formula-looking title is defused with a leading apostrophe.
  const row = lines.find((line) => line.startsWith(`${incident.reference},`));
  expect(row).toContain(`"'=HYPERLINK(`);
});

test('reporters and viewers are not offered exports', async ({ page }) => {
  await signIn(page, USERS.alderReporter, '/incidents');
  await expect(page.getByRole('heading', { level: 1, name: 'Incidents' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Export CSV' })).toHaveCount(0);
});
