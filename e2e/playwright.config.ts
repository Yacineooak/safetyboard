import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end suites against the running compose stack (`docker compose up -d --wait`): the
 * real web BFF, API, worker, Keycloak, PostgreSQL, Redis and object storage. Nothing is
 * mocked. Every test signs in through Keycloak in its own browser context.
 */
const CI = process.env.CI !== undefined && process.env.CI !== '';

export default defineConfig({
  testDir: './tests',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  // Tests create their own synthetic data with unique titles, so files can run in parallel.
  fullyParallel: false,
  workers: CI ? 2 : 3,
  // No retries: a flaky test is a bug to fix, not to hide.
  retries: 0,
  forbidOnly: CI,
  reporter: CI
    ? [['list'], ['github'], ['html', { open: 'never' }]]
    : [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:3000',
    locale: 'en-GB',
    timezoneId: 'UTC',
    // Kept for failed tests only, and uploaded by CI (e2e.yml).
    trace: 'retain-on-failure',
    video: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    // A phone-sized viewport for sign-in and the accessibility checks (responsive from 360 px).
    { name: 'mobile', use: { ...devices['Pixel 7'] }, testMatch: /(auth|a11y)\.spec\.ts$/ },
  ],
});
