import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';

import { type DemoUser, settled, signIn, USERS } from '../support/session';

/*
 * Accessibility: axe (WCAG 2.1 A and AA rules) on every main page, in the light and dark
 * themes, on a desktop and a phone-sized viewport (playwright.config.ts). Any serious or
 * critical violation fails the test, listed with the elements it found.
 */
const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

// axe judges what is on screen: a page or a live-feed item caught halfway through its fade-in
// fails contrast. Under reduced motion nothing animates (template.tsx, activity-feed.tsx), so
// the scan sees settled pages; at rest both settings render the same colors.
test.use({ reducedMotion: 'reduce' });

async function expectNoSeriousViolations(page: Page, label: string) {
  await settled(page);
  const results = await new AxeBuilder({ page }).withTags(WCAG).analyze();
  const serious = results.violations
    .filter((violation) => violation.impact === 'serious' || violation.impact === 'critical')
    .map((violation) => ({
      rule: violation.id,
      impact: violation.impact,
      help: violation.help,
      elements: violation.nodes.slice(0, 5).map((node) => node.target.join(' ')),
    }));
  expect(serious, `${label}: ${JSON.stringify(serious, null, 2)}`).toEqual([]);
}

/** Different users per project and theme, so no one user's rate-limit budget carries the run. */
function userFor(project: string, theme: 'light' | 'dark'): DemoUser {
  if (project === 'mobile') return theme === 'light' ? USERS.birchManager : USERS.alderReporter;
  return theme === 'light' ? USERS.alderManager : USERS.alderAdmin;
}

for (const theme of ['light', 'dark'] as const) {
  test.describe(`${theme} theme`, () => {
    test.use({ colorScheme: theme });

    test('the sign-in page', async ({ page }) => {
      await page.goto('/login');
      await expectNoSeriousViolations(page, '/login');
    });

    test('every signed-in page', async ({ page }, testInfo) => {
      await signIn(page, userFor(testInfo.project.name, theme));
      const list = (await (await page.request.get('/api/v1/incidents?limit=1')).json()) as {
        items: { id: string }[];
      };
      const pages = [
        '/',
        '/incidents',
        '/incidents/new',
        '/actions?view=all',
        '/sites',
        '/people',
        '/settings',
      ];
      const first = list.items[0];
      if (first !== undefined) pages.splice(2, 0, `/incidents/${first.id}`);

      for (const path of pages) {
        await page.goto(path);
        await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
        await expectNoSeriousViolations(page, `${path} (${theme})`);
      }
    });
  });
}

test('the command palette works from the keyboard alone', async ({ page }, testInfo) => {
  await signIn(page, userFor(testInfo.project.name, 'dark'));
  const list = (await (await page.request.get('/api/v1/incidents?limit=1')).json()) as {
    items: { id: string; reference: string }[];
  };

  await page.keyboard.press('Control+k');
  const palette = page.getByRole('dialog', { name: 'Search and commands' });
  const search = palette.getByRole('combobox', { name: 'Search incidents or type a command' });
  await expect(search).toBeFocused();
  await expectNoSeriousViolations(page, 'command palette');

  // The palette also searches incidents as you type: wait for that answer before choosing.
  const searched = page.waitForResponse((response) =>
    response.url().includes('/api/v1/incidents?q=corrective'),
  );
  await search.fill('corrective');
  await searched;
  await expect(palette.getByRole('option').first()).toHaveText('Corrective actions');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/actions$/);
  await expect(palette).toBeHidden();

  const first = list.items[0];
  if (first === undefined) return;
  await page.getByRole('button', { name: 'Search or jump to…' }).click();
  await search.fill(first.reference);
  await expect(palette.getByRole('group', { name: 'Incidents' })).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/incidents/${first.id}$`));
});

test('keyboard users can skip straight to the content', async ({ page }, testInfo) => {
  await signIn(page, userFor(testInfo.project.name, 'light'), '/incidents');
  await page.keyboard.press('Tab');
  const skip = page.getByRole('link', { name: 'Skip to content' });
  await expect(skip).toBeFocused();
  await expect(skip).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.locator('main#main')).toBeFocused();
});
