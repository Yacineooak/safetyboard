import { expect, test } from '@playwright/test';

import { APP_ORIGIN, type DemoUser, signIn, signInThrough, USERS } from '../support/session';

/** What each role is offered (the API enforces the same rules; ADR-0005). */
const ROLES: readonly {
  readonly user: DemoUser;
  readonly report: boolean;
  readonly export: boolean;
  readonly manageSites: boolean;
}[] = [
  { user: USERS.alderAdmin, report: true, export: true, manageSites: true },
  { user: USERS.alderManager, report: true, export: true, manageSites: false },
  { user: USERS.alderReporter, report: true, export: false, manageSites: false },
  { user: USERS.alderViewer, report: false, export: false, manageSites: false },
];

test.describe('signing in, per role', () => {
  for (const { user, report, export: canExport, manageSites } of ROLES) {
    test(`${user.role} signs in through Keycloak and sees only what the role allows`, async ({
      page,
    }) => {
      await signIn(page, user);
      await expect(page.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible();
      await expect(
        page.getByText(`Welcome back, ${user.name}. You are signed in as ${user.role}.`),
      ).toBeVisible();

      await page
        .getByRole('navigation', { name: 'Main' })
        .getByRole('link', { name: 'Incidents' })
        .click();
      await expect(page.getByRole('heading', { level: 1, name: 'Incidents' })).toBeVisible();
      await expect(page.getByRole('link', { name: 'Report an incident' }).first()).toBeVisible({
        visible: report,
      });
      await expect(page.getByRole('button', { name: 'Export CSV' })).toHaveCount(canExport ? 1 : 0);

      await page.goto('/sites');
      await expect(page.getByRole('heading', { level: 1, name: 'Sites' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Add a site' })).toHaveCount(
        manageSites ? 1 : 0,
      );
    });
  }

  test('no token is ever readable by page scripts', async ({ page }) => {
    await signIn(page, USERS.alderManager);
    const exposed = await page.evaluate(() => ({
      cookies: document.cookie,
      local: JSON.stringify(Object.entries(window.localStorage)),
      session: JSON.stringify(Object.entries(window.sessionStorage)),
      html: document.documentElement.outerHTML,
    }));
    // The only readable cookie is the CSRF token; the session cookies are httpOnly.
    expect(exposed.cookies.split('; ').map((cookie) => cookie.split('=')[0])).toEqual([
      '__Host-sb-csrf',
    ]);
    const jwt = /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/;
    for (const place of [exposed.cookies, exposed.local, exposed.session, exposed.html]) {
      expect(place).not.toMatch(jwt);
    }
    // The browser holds the session cookies, but they are httpOnly and sealed.
    const cookies = await page.context().cookies();
    const session = cookies.filter((cookie) => cookie.name.startsWith('__Host-sb-session'));
    expect(session.length).toBeGreaterThan(0);
    for (const cookie of session) {
      expect(cookie).toMatchObject({ httpOnly: true, secure: true, sameSite: 'Lax', path: '/' });
      expect(cookie.value).not.toMatch(jwt);
    }
  });

  test('returns to the page that asked for sign-in', async ({ page }) => {
    await page.goto('/incidents?status=open');
    await expect(page).toHaveURL(/\/login\?returnTo=/);
    await signIn(page, USERS.alderViewer, '/incidents?status=open');
    await expect(page).toHaveURL(/\/incidents\?status=open$/);
    await expect(page.getByRole('combobox', { name: 'Status' })).toHaveValue('open');
  });

  test('never returns to another site, even through a path that normalizes to one', async ({
    page,
  }) => {
    // `/.//evil.example/` becomes `//evil.example/` once dot segments are removed. A link
    // straight to the sign-in route skips the sign-in page and its own check.
    await signInThrough(
      page,
      USERS.alderViewer,
      `/api/auth/login?returnTo=${encodeURIComponent('/.//evil.example/')}`,
    );
    await expect(page).toHaveURL(`${APP_ORIGIN}/`);
  });

  test('signs out of the app and of Keycloak', async ({ page }) => {
    await signIn(page, USERS.alderReporter);
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/login/);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Sign in to SafetyBoard' }),
    ).toBeVisible();
    expect(
      (await page.context().cookies()).filter((cookie) => cookie.name.startsWith('__Host-sb')),
    ).toEqual([]);

    // The Keycloak session ended too: signing in again asks for the password.
    await page.getByRole('link', { name: 'Sign in with your organization account' }).click();
    await expect(page.locator('#password')).toBeVisible();
  });
});
