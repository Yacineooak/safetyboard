import { expect, test } from '@playwright/test';

import {
  APP_ORIGIN,
  reportIncident,
  signedInPage,
  signIn,
  unique,
  USERS,
} from '../support/session';

/*
 * Tenant isolation as a user meets it, on top of the database's row-level security suites:
 * another organization's incident does not exist for you, in the UI, through the BFF, or by
 * guessing its id.
 */
test('another organization cannot see, find or change an incident', async ({ page, browser }) => {
  const alder = await signedInPage(browser, USERS.alderReporter);
  const incident = await reportIncident(alder, unique('Isolation probe'), 'Low');

  await signIn(page, USERS.birchManager);

  // By its URL: the same page as an incident that does not exist.
  await page.goto(`/incidents/${incident.id}`);
  await expect(page.getByText('Incident not found')).toBeVisible();
  await expect(page.getByText(incident.reference)).toHaveCount(0);

  // By search: nothing.
  await page.goto(`/incidents?q=${encodeURIComponent(incident.reference)}`);
  await expect(page.getByText('No incidents match this view')).toBeVisible();

  // Through the BFF, with Birch's own session: 404, never 403 (no hint that it exists).
  const read = await page.request.get(`/api/v1/incidents/${incident.id}`);
  expect(read.status()).toBe(404);
  const csrf =
    (await page.context().cookies()).find((cookie) => cookie.name === '__Host-sb-csrf')?.value ??
    '';
  const write = await page.request.patch(`/api/v1/incidents/${incident.id}`, {
    headers: { origin: APP_ORIGIN, 'x-csrf-token': csrf },
    data: { version: 1, title: 'Taken over' },
  });
  expect(write.status()).toBe(404);
  const transition = await page.request.post(`/api/v1/incidents/${incident.id}/transitions`, {
    headers: { origin: APP_ORIGIN, 'x-csrf-token': csrf },
    data: { to: 'investigating', version: 1 },
  });
  expect(transition.status()).toBe(404);

  // Alder still sees it unchanged.
  await alder.reload();
  await expect(alder.getByRole('heading', { level: 1 })).not.toHaveText('Taken over');
});

test("each organization's lists hold only its own incidents", async ({ page, browser }) => {
  const alder = await signedInPage(browser, USERS.alderManager);
  const alderIncidents = (await (
    await alder.request.get('/api/v1/incidents?limit=100')
  ).json()) as {
    items: { reference: string; id: string }[];
  };

  await signIn(page, USERS.birchManager);
  const birchIncidents = (await (await page.request.get('/api/v1/incidents?limit=100')).json()) as {
    items: { id: string }[];
  };
  const birchIds = new Set(birchIncidents.items.map((item) => item.id));
  expect(alderIncidents.items.length).toBeGreaterThan(0);
  expect(alderIncidents.items.some((item) => birchIds.has(item.id))).toBe(false);

  // The page shows the same: no Alder incident in Birch's table.
  await page.goto('/incidents');
  const table = page.getByRole('table');
  await expect(table).toBeVisible();
  for (const item of alderIncidents.items.slice(0, 5)) {
    await expect(table.getByRole('link', { name: item.reference, exact: true })).toHaveCount(0);
  }
});

test('the API itself answers nothing without a token', async ({ request }) => {
  // The browser never holds a token, so it cannot call the API directly: only through the BFF.
  const api = process.env.E2E_API_URL ?? 'http://localhost:4000';
  const response = await request.get(`${api}/api/v1/incidents`);
  expect(response.status()).toBe(401);
  // And the BFF refuses a client with no session.
  const bff = await request.get('/api/v1/incidents');
  expect(bff.status()).toBe(401);
});
