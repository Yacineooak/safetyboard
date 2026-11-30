import { type Browser, expect, type Page } from '@playwright/test';

/** The demo users (docker/keycloak/realm-export.json). Their password is demo-only. */
export const USERS = {
  alderAdmin: { username: 'admin@alder.example', name: 'Amara Okafor', role: 'Admin' },
  alderManager: { username: 'manager@alder.example', name: 'Lukas Brandt', role: 'Manager' },
  alderReporter: { username: 'reporter@alder.example', name: 'Priya Raman', role: 'Reporter' },
  alderViewer: { username: 'viewer@alder.example', name: 'Hana Sato', role: 'Viewer' },
  birchManager: { username: 'manager@birch.example', name: 'Sofia Lindqvist', role: 'Manager' },
} as const;
export type DemoUser = (typeof USERS)[keyof typeof USERS];

const PASSWORD = process.env.SAFETYBOARD_DEMO_PASSWORD ?? 'demo-only-Passw0rd';

/** The web app's origin, as in playwright.config.ts. */
export const APP_ORIGIN = new URL(process.env.E2E_BASE_URL ?? 'http://localhost:3000').origin;

/**
 * Signs in the way a person does: the app's sign-in page, then Keycloak's form, then back to
 * `returnTo`. Every test signs in in its own context: refresh tokens are single-use, so
 * contexts never share a saved session.
 */
export async function signIn(page: Page, user: DemoUser, returnTo = '/'): Promise<void> {
  await page.goto(`/login?returnTo=${encodeURIComponent(returnTo)}`);
  await page.getByRole('link', { name: 'Sign in with your organization account' }).click();
  await completeKeycloakSignIn(page, user);
}

/**
 * Signs in from a URL that goes straight to Keycloak, such as `/api/auth/login?returnTo=...`
 * in a link from someone else, skipping the app's sign-in page.
 */
export async function signInThrough(page: Page, user: DemoUser, loginUrl: string): Promise<void> {
  await page.goto(loginUrl);
  await completeKeycloakSignIn(page, user);
}

/** Keycloak's form, then back to the app, which must be interactive before the test goes on. */
async function completeKeycloakSignIn(page: Page, user: DemoUser): Promise<void> {
  await page.waitForURL(/\/realms\/safetyboard\/protocol\/openid-connect\/auth/);
  await page.locator('#username').fill(user.username);
  await page.locator('#password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign In' }).click();
  await page.waitForURL(
    (url) => url.origin === APP_ORIGIN && !url.pathname.startsWith('/api/auth'),
  );
  await expect(page.getByRole('banner').getByRole('link', { name: user.name })).toBeVisible();
  await waitForInteractiveShell(page);
}

/**
 * Pages are server-rendered, so they appear before their scripts run, and a key press or a
 * client-side handler in between is lost. The command palette button advertises its keyboard
 * shortcut only once React has attached it: from then on the app shell is interactive.
 */
export async function waitForInteractiveShell(page: Page): Promise<void> {
  await expect(page.getByRole('button', { name: 'Search or jump to…' })).toHaveAttribute(
    'aria-keyshortcuts',
    'Control+K Meta+K',
  );
}

/** A fresh browser context for another user in the same test. */
export async function signedInPage(
  browser: Browser,
  user: DemoUser,
  returnTo = '/',
): Promise<Page> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await signIn(page, user, returnTo);
  return page;
}

/** A title no other test or run uses. */
export function unique(label: string): string {
  return `${label} ${Date.now().toString(36)}${Math.floor(Math.random() * 1_000).toString(36)}`;
}

/** Waits until no region on the page is still loading (skeletons gone). */
export async function settled(page: Page): Promise<void> {
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
}

/** The incident page's header: its title, reference, status and severity badges, its buttons. */
export function incidentHeader(page: Page) {
  return page.locator('article > header');
}

/** Reports an incident through the form and returns its detail page's id and reference. */
export async function reportIncident(
  page: Page,
  title: string,
  severity: 'Low' | 'Medium' | 'High' | 'Critical' = 'High',
): Promise<{ readonly id: string; readonly reference: string }> {
  await page.goto('/incidents/new');
  await page.getByRole('textbox', { name: /Title/ }).fill(title);
  await page.getByRole('textbox', { name: /Description/ }).fill('Synthetic end-to-end report.');
  await page.getByRole('combobox', { name: /Severity/ }).selectOption({ label: severity });
  await page.getByRole('combobox', { name: /Site/ }).selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Report incident' }).click();
  await page.waitForURL(/\/incidents\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
  const reference =
    (
      await page
        .getByRole('navigation', { name: 'Breadcrumb' })
        .locator('[aria-current="page"]')
        .textContent()
    )?.trim() ?? '';
  return { id: page.url().split('/').pop() ?? '', reference };
}
