import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { expect, type Page, test } from '@playwright/test';

import { settled, signedInPage, signIn, USERS } from '../support/session';

/*
 * The README's screenshots and the demo GIF's frames, from the seeded demo tenant (synthetic
 * data). A manager reports an incident, investigates, assigns a corrective action, completes
 * it and closes the incident, while an admin's dashboard updates live in another browser.
 * media/make_gif.py turns the frames into docs/media/demo.gif.
 */
const DOCS = path.join(import.meta.dirname, '..', '..', 'docs', 'media');
const FRAMES = path.join(import.meta.dirname, 'frames');
const PASSWORD = process.env.SAFETYBOARD_DEMO_PASSWORD ?? 'demo-only-Passw0rd';

interface Frame {
  readonly file: string;
  readonly caption: string;
  readonly seconds: number;
}

const frames: Frame[] = [];

async function frame(page: Page, caption: string, seconds = 1.8) {
  await settled(page);
  const file = `${String(frames.length + 1).padStart(2, '0')}.png`;
  await page.screenshot({ path: path.join(FRAMES, file) });
  frames.push({ file, caption, seconds });
}

async function still(page: Page, name: string) {
  await settled(page);
  await page.screenshot({ path: path.join(DOCS, name) });
}

test.beforeAll(async () => {
  await mkdir(DOCS, { recursive: true });
  await mkdir(FRAMES, { recursive: true });
});

test('README screenshots', async ({ page, browser }) => {
  await page.goto('/login');
  await still(page, 'sign-in.png');

  await signIn(page, USERS.alderManager);
  await expect(page.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible();
  await still(page, 'dashboard.png');

  await page.goto('/incidents');
  await still(page, 'incidents.png');
  // One with corrective actions and some history, to show more than an empty incident.
  await page.goto('/incidents?status=corrective_action');
  await page.getByRole('table').getByRole('link').first().click();
  await page.waitForURL(/\/incidents\/[0-9a-f-]{36}$/);
  await still(page, 'incident.png');

  await page.goto('/actions?view=all');
  await still(page, 'actions.png');

  const dark = await browser.newContext({
    colorScheme: 'dark',
    reducedMotion: 'reduce',
    viewport: { width: 1280, height: 800 },
  });
  const darkPage = await dark.newPage();
  await signIn(darkPage, USERS.alderAdmin);
  await still(darkPage, 'dashboard-dark.png');
  await dark.close();
});

test('demo GIF frames', async ({ page, browser }) => {
  const title = 'Forklift clipped a racking leg in aisle 4';

  // The admin watches the dashboard in another browser.
  const watcher = await signedInPage(browser, USERS.alderAdmin);
  await expect(watcher.getByText('Live', { exact: true })).toBeVisible();

  // Sign in through Keycloak.
  await page.goto('/login');
  await frame(page, 'Sign in: the BFF starts an OIDC code flow with PKCE');
  await page.getByRole('link', { name: 'Sign in with your organization account' }).click();
  await page.waitForURL(/\/realms\/safetyboard\/protocol\/openid-connect\/auth/);
  await page.locator('#username').fill(USERS.alderManager.username);
  await page.locator('#password').fill(PASSWORD);
  await frame(page, 'Keycloak signs the manager in (a demo-only password)');
  await page.getByRole('button', { name: 'Sign In' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible();
  await frame(page, 'Back in the app: the tokens stay on the server, in a sealed cookie');

  // Report an incident.
  await page.goto('/incidents/new');
  await page.getByRole('textbox', { name: /Title/ }).fill(title);
  await page
    .getByRole('textbox', { name: /Description/ })
    .fill('A reach truck clipped the upright turning into aisle 4. Nobody was hurt.');
  await page.getByRole('combobox', { name: /Severity/ }).selectOption({ label: 'High' });
  await page.getByRole('combobox', { name: /Site/ }).selectOption({ index: 1 });
  await frame(page, 'Report an incident');
  await page.getByRole('button', { name: 'Report incident' }).click();
  await page.waitForURL(/\/incidents\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
  await frame(page, 'Reported, with a reference numbered per tenant');

  // The admin's dashboard shows it without a reload.
  await expect(watcher.getByText(/reported/i).first()).toBeVisible();
  await frame(watcher, 'Meanwhile, the admin dashboard updates live (server-sent events)', 2.6);

  // Investigate and assign a corrective action.
  await page.getByRole('button', { name: 'Start investigation' }).click();
  await expect(page.getByText('Moved to Investigating')).toBeVisible();
  await page.getByRole('button', { name: 'Add corrective action' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a corrective action' });
  await dialog
    .getByRole('textbox', { name: /Title/ })
    .fill('Fit a column guard to the aisle 4 upright');
  await dialog
    .getByRole('combobox', { name: 'Owner' })
    .selectOption({ label: USERS.alderManager.name });
  await frame(page, 'Investigate, then assign a corrective action');
  await dialog.getByRole('button', { name: 'Add action' }).click();
  await expect(page.getByText('Corrective action added')).toBeVisible();
  await page.getByRole('button', { name: 'Move to corrective action' }).click();
  await expect(page.getByText('Moved to Corrective action')).toBeVisible();
  await frame(page, 'The workflow offers only the next valid steps');

  // Complete it and close the incident.
  await page.getByRole('button', { name: /^Mark done: / }).click();
  await expect(page.getByText('Action done')).toBeVisible();
  await page.getByRole('button', { name: 'Close incident' }).click();
  await frame(page, 'Every action done: closing asks for confirmation');
  await page
    .getByRole('dialog', { name: 'Close incident?' })
    .getByRole('button', { name: 'Close incident' })
    .click();
  await expect(page.getByText('Moved to Closed')).toBeVisible();
  await page.getByRole('region', { name: 'Timeline' }).scrollIntoViewIfNeeded();
  await frame(page, 'Closed. The timeline comes from the append-only audit trail', 2.6);

  await expect(watcher.getByText(/closed/i).first()).toBeVisible();
  await frame(watcher, 'The admin live feed followed every step', 3);

  await writeFile(path.join(FRAMES, 'frames.json'), `${JSON.stringify(frames, null, 2)}\n`);
});
