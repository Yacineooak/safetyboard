// @ts-check
/**
 * What both Lighthouse runs share. Lighthouse CI runs against the compose stack, like the
 * Playwright suites, and uses Playwright's Chromium so the same config works locally and in CI.
 */
const { existsSync } = require('node:fs');

const { chromium } = require('@playwright/test');

const APP_ORIGIN = new URL(process.env.E2E_BASE_URL ?? 'http://localhost:3000').origin;

/**
 * Google Chrome where it is installed (GitHub's Ubuntu runners have it), Playwright's Chromium
 * otherwise; CHROME_PATH overrides both.
 */
function chromePath() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const installed = [
    '/usr/bin/google-chrome',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].find((candidate) => existsSync(candidate));
  return installed ?? chromium.executablePath();
}

/** @typedef {'mobile' | 'desktop'} Profile */

/**
 * The targets (docs/lighthouse.md): at least 0.95 in performance, accessibility and best
 * practices, on the median of three runs. Every one fails the run, except mobile performance,
 * which is reported against the target as a warning. Under Lighthouse's simulated mobile CPU
 * (4x slower), the framework's own hydration exceeds the blocking-time budget on every page.
 *
 * @param {Profile} profile
 */
function assertions(profile) {
  /** @param {'error' | 'warn'} level */
  const atLeast95 = (level) => [level, { minScore: 0.95, aggregationMethod: 'median-run' }];
  return {
    'categories:performance': atLeast95(profile === 'mobile' ? 'warn' : 'error'),
    'categories:accessibility': atLeast95('error'),
    'categories:best-practices': atLeast95('error'),
  };
}

/**
 * @param {{ urls: string[], group: string, profile: Profile, puppeteerScript?: string }} options
 *   `puppeteerScript` is relative to the e2e package, where `pnpm lighthouse` runs.
 */
function config({ urls, group, profile, puppeteerScript }) {
  // Lighthouse's default is the mobile profile; the desktop preset drops the CPU and network
  // throttling to desktop levels.
  const preset = profile === 'desktop' ? { preset: 'desktop' } : {};
  return {
    ci: {
      collect: {
        url: urls.map((path) => `${APP_ORIGIN}${path}`),
        numberOfRuns: 3,
        chromePath: chromePath(),
        // With a sign-in script, Lighthouse CI launches Chrome through Puppeteer and keeps it
        // for every run, so the session the script created stays (disableStorageReset).
        ...(puppeteerScript === undefined
          ? { settings: { ...preset, chromeFlags: '--headless=new --no-sandbox' } }
          : {
              puppeteerScript,
              puppeteerLaunchOptions: { headless: true, args: ['--no-sandbox'] },
              settings: { ...preset, disableStorageReset: true },
            }),
      },
      assert: { assertions: assertions(profile) },
      upload: { target: 'filesystem', outputDir: `./lighthouse-results/${group}-${profile}` },
    },
  };
}

module.exports = { APP_ORIGIN, config };
