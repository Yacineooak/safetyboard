import { expect, test } from '@playwright/test';

import {
  incidentHeader,
  reportIncident,
  signedInPage,
  signIn,
  unique,
  USERS,
} from '../support/session';

/*
 * The whole workflow, each step by the role that owns it, in separate browsers:
 * report → investigate → assign an action → corrective action → complete → close → reopen.
 */
test('an incident goes from report to closure, then an admin reopens it', async ({
  page,
  browser,
}) => {
  // Three people sign in through Keycloak, and one step waits for a live update: about 20 s on
  // an idle machine, and past the default 60 s once on a loaded one.
  test.slow();
  const title = unique('Forklift clipped a racking leg');

  // The reporter reports it, and may still edit it while it is new.
  await signIn(page, USERS.alderReporter);
  const incident = await reportIncident(page, title, 'High');
  expect(incident.reference).toMatch(/^INC-\d{4}-\d{4,}$/);
  await expect(page.getByText(`Reported as ${incident.reference}`)).toBeVisible();
  await expect(incidentHeader(page).getByText('Reported', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Edit' })).toBeVisible();

  // A manager investigates and assigns a corrective action to the reporter.
  const manager = await signedInPage(browser, USERS.alderManager, `/incidents/${incident.id}`);
  await manager.getByRole('button', { name: 'Start investigation' }).click();
  await expect(manager.getByText('Moved to Investigating')).toBeVisible();
  await manager.getByRole('button', { name: 'Add corrective action' }).click();
  const dialog = manager.getByRole('dialog', { name: 'Add a corrective action' });
  const actionTitle = unique('Fit a column guard');
  await dialog.getByRole('textbox', { name: /Title/ }).fill(actionTitle);
  await dialog
    .getByRole('combobox', { name: 'Owner' })
    .selectOption({ label: USERS.alderReporter.name });
  await dialog.getByRole('button', { name: 'Add action' }).click();
  await expect(manager.getByText('Corrective action added')).toBeVisible();
  await manager.getByRole('button', { name: 'Move to corrective action' }).click();
  await expect(manager.getByText('Moved to Corrective action')).toBeVisible();
  // It cannot be closed while the action is open.
  await expect(manager.getByRole('button', { name: 'Close incident' })).toHaveCount(0);

  // The reporter owns the action, so they may complete it (and only that).
  await page.goto(`/incidents/${incident.id}`);
  await expect(page.getByRole('button', { name: `Start: ${actionTitle}` })).toHaveCount(0);
  await page.getByRole('button', { name: `Mark done: ${actionTitle}` }).click();
  await expect(page.getByText('Action done')).toBeVisible();

  // The manager's open page updates by itself (live events), and closing asks first.
  await expect(manager.getByRole('button', { name: 'Close incident' })).toBeVisible({
    timeout: 20_000,
  });
  await manager.getByRole('button', { name: 'Close incident' }).click();
  await manager
    .getByRole('dialog', { name: 'Close incident?' })
    .getByRole('button', { name: 'Close incident' })
    .click();
  await expect(manager.getByText('Moved to Closed')).toBeVisible();
  await expect(manager.getByRole('button', { name: 'Reopen' })).toHaveCount(0);
  await expect(
    manager.getByRole('region', { name: 'Timeline' }).getByText('moved it to Closed'),
  ).toBeVisible();
  // Closed incidents are frozen: no uploads, no action buttons.
  await expect(manager.getByText('Attach a file')).toHaveCount(0);
  await expect(manager.getByRole('button', { name: 'Add corrective action' })).toHaveCount(0);

  // Only an admin reopens.
  const admin = await signedInPage(browser, USERS.alderAdmin, `/incidents/${incident.id}`);
  await admin.getByRole('button', { name: 'Reopen' }).click();
  await admin
    .getByRole('dialog', { name: 'Reopen?' })
    .getByRole('button', { name: 'Reopen' })
    .click();
  await expect(admin.getByText('Moved to Reopened')).toBeVisible();
  await expect(incidentHeader(admin).getByText('Reopened', { exact: true })).toBeVisible();
  await expect(admin.getByRole('button', { name: 'Start investigation' })).toBeVisible();

  // The list shows its current status.
  await admin.goto(`/incidents?q=${encodeURIComponent(incident.reference)}`);
  const row = admin.getByRole('row', { name: new RegExp(incident.reference) });
  await expect(row.getByText('Reopened')).toBeVisible();
});

test('a viewer reads an incident but is offered no change', async ({ page, browser }) => {
  const reporter = await signedInPage(browser, USERS.alderReporter);
  const incident = await reportIncident(
    reporter,
    unique('Loose handrail on the mezzanine stairs'),
    'Medium',
  );

  await signIn(page, USERS.alderViewer, `/incidents/${incident.id}`);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  for (const name of ['Edit', 'Start investigation', 'Add corrective action']) {
    await expect(page.getByRole('button', { name })).toHaveCount(0);
  }
  await expect(page.getByText('Attach a file')).toHaveCount(0);

  await page.goto('/incidents/new');
  await expect(page.getByText('You cannot report incidents')).toBeVisible();
});
