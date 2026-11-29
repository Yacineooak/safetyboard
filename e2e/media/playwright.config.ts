import { defineConfig, devices } from '@playwright/test';

/**
 * Captures the README's screenshots and the demo GIF's frames (media/capture.media.ts) from a
 * freshly seeded compose stack. Not a test suite: run it on demand (docs/local-development.md).
 */
export default defineConfig({
  testDir: '.',
  testMatch: /\.media\.ts$/,
  timeout: 180_000,
  expect: { timeout: 20_000 },
  workers: 1,
  retries: 0,
  reporter: 'list',
  use: {
    ...devices['Desktop Chrome'],
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:3000',
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 1,
    locale: 'en-GB',
    timezoneId: 'UTC',
    colorScheme: 'light',
    // Nothing caught halfway through a fade.
    reducedMotion: 'reduce',
  },
});
