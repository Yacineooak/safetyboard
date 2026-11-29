// @ts-check
/**
 * Runs before each Lighthouse run of a signed-in page. The first time it signs in through the
 * app and Keycloak, the way a person does; later runs find the session cookie still in the
 * browser (disableStorageReset) and do nothing. Synthetic demo user, demo-only password.
 *
 * It waits for page loads, never for an idle network: signed-in pages keep the live event
 * stream open.
 */
const { APP_ORIGIN } = require('./shared.cjs');

const USERNAME = process.env.LIGHTHOUSE_USERNAME ?? 'manager@alder.example';
const PASSWORD = process.env.SAFETYBOARD_DEMO_PASSWORD ?? 'demo-only-Passw0rd';

/** @param {import('puppeteer-core').Browser} browser */
module.exports = async (browser) => {
  const page = await browser.newPage();
  try {
    await page.goto(`${APP_ORIGIN}/`, { waitUntil: 'load' });
    if (!new URL(page.url()).pathname.startsWith('/login')) return;

    await Promise.all([
      page.waitForNavigation({ waitUntil: 'load' }),
      page.click('a[href^="/api/auth/login"]'),
    ]);
    await page.waitForSelector('#username');
    await page.type('#username', USERNAME);
    await page.type('#password', PASSWORD);
    await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), page.click('#kc-login')]);
    if (new URL(page.url()).origin !== APP_ORIGIN || page.url().includes('/login')) {
      throw new Error(`Sign-in did not return to the app (ended at ${page.url()})`);
    }
  } finally {
    await page.close();
  }
};
