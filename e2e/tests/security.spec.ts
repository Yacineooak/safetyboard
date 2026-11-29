import { expect, type Page, test } from '@playwright/test';

import { APP_ORIGIN, settled, signIn, USERS } from '../support/session';

/*
 * The browser-facing hardening (ADR-0011), checked in a real browser against the compose
 * stack: a nonce-based CSP on every page that nothing on the page breaks, injected script
 * that does not run, no framing, the static headers everywhere, and the cookie flags.
 */

const STATIC_HEADERS = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'same-origin',
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-origin',
};

const API = process.env.E2E_API_URL ?? 'http://localhost:4000';

const nonceOf = (policy: string | undefined) => /'nonce-([^']+)'/.exec(policy ?? '')?.[1];

/** Records every CSP violation the page reports, from its first script on. */
async function watchViolations(page: Page) {
  await page.addInitScript(() => {
    const seen: string[] = [];
    (window as unknown as { __violations: string[] }).__violations = seen;
    document.addEventListener('securitypolicyviolation', (event) => {
      seen.push(`${event.effectiveDirective} blocked ${event.blockedURI || 'inline'}`);
    });
  });
  return () =>
    page.evaluate(() => (window as unknown as { __violations?: string[] }).__violations ?? []);
}

/** The page's policy nonce, after checking the response's headers. */
async function visit(page: Page, path: string) {
  const response = await page.goto(path);
  expect(response?.status(), path).toBe(200);
  const headers = response?.headers() ?? {};
  expect(headers, path).toMatchObject(STATIC_HEADERS);
  const policy = headers['content-security-policy'];
  expect(policy, path).toContain("'strict-dynamic'");
  expect(policy, path).toContain("frame-ancestors 'none'");
  // Pages carry tenant data: never stored by the browser or a shared cache.
  expect(headers['cache-control'], path).toContain('no-store');
  const nonce = nonceOf(policy);
  expect(nonce, path).toBeDefined();
  await settled(page);
  return nonce ?? '';
}

/** Every inline script on the page carries the nonce; scripts it loaded need not. */
async function inlineScriptNonces(page: Page) {
  return page.evaluate(() =>
    [...document.scripts].filter((script) => script.src === '').map((script) => script.nonce),
  );
}

test('every page gets its own nonce, which every inline script carries, and nothing violates', async ({
  page,
}) => {
  const violations = await watchViolations(page);

  const loginNonce = await visit(page, '/login');
  expect(await inlineScriptNonces(page)).not.toHaveLength(0);
  expect(new Set(await inlineScriptNonces(page))).toEqual(new Set([loginNonce]));
  expect(await violations()).toEqual([]);

  await signIn(page, USERS.alderAdmin);
  const incidents = (await (await page.request.get('/api/v1/incidents?limit=1')).json()) as {
    items: { id: string }[];
  };
  const pages = [
    '/',
    '/incidents',
    `/incidents/${incidents.items[0]?.id ?? ''}`,
    '/incidents/new',
    '/actions?view=all',
    '/sites',
    '/people',
    '/settings',
  ];
  const nonces = new Set([loginNonce]);
  for (const path of pages) {
    const nonce = await visit(page, path);
    nonces.add(nonce);
    // The theme script, Next.js's bootstrap and its streamed payloads.
    expect(new Set(await inlineScriptNonces(page)), path).toEqual(new Set([nonce]));
    expect(await violations(), path).toEqual([]);
  }
  // A fresh nonce for every response.
  expect(nonces.size).toBe(pages.length + 1);

  // Client-side navigation loads code through trusted scripts: still nothing blocked.
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Incidents' })
    .click();
  await expect(page.getByRole('heading', { level: 1, name: 'Incidents' })).toBeVisible();
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Dashboard' })
    .click();
  await expect(page.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible();
  expect(await violations()).toEqual([]);
});

test('markup injected into a page cannot run script', async ({ page }) => {
  const violations = await watchViolations(page);
  // What a stored XSS would put in the HTML: an inline script and an event handler. The
  // response keeps the server's own CSP header.
  await page.route('**/login', async (route) => {
    const response = await route.fetch();
    const html = (await response.text()).replace(
      '</body>',
      '<script>window.__inline = true</script><img alt="" src="data:," onerror="window.__handler = true"></body>',
    );
    await route.fulfill({ response, body: html });
  });
  await visit(page, '/login');

  const ran = await page.evaluate(() => {
    const flags = window as unknown as { __inline?: boolean; __handler?: boolean };
    return { inline: flags.__inline === true, handler: flags.__handler === true };
  });
  expect(ran).toEqual({ inline: false, handler: false });
  await expect
    .poll(violations)
    .toEqual(
      expect.arrayContaining(['script-src-elem blocked inline', 'script-src-attr blocked inline']),
    );
  // The page itself still works: its own scripts carry the nonce.
  await expect(
    page.getByRole('link', { name: 'Sign in with your organization account' }),
  ).toBeVisible();
});

test('no other site can frame the app', async ({ page }) => {
  await page.setContent(`<iframe title="framed" src="${APP_ORIGIN}/login"></iframe>`);
  const framed = page.frames().find((frame) => frame !== page.mainFrame());
  // Chromium replaces a frame its frame-ancestors policy refuses with an error page.
  await expect.poll(() => framed?.url()).toMatch(/^chrome-error:/);
  await expect(page.frameLocator('iframe').getByRole('link', { name: /Sign in/ })).toHaveCount(0);
});

test('BFF routes, static assets and the API carry their headers too', async ({ page, request }) => {
  const health = await request.get('/api/health');
  expect(health.headers()).toMatchObject({
    ...STATIC_HEADERS,
    'content-security-policy': "default-src 'none'; base-uri 'none'; frame-ancestors 'none'",
  });

  await page.goto('/login');
  const asset = await page.evaluate(() =>
    [...document.scripts].map((script) => script.src).find((src) => src.includes('/_next/static/')),
  );
  expect(asset).toBeDefined();
  const script = await request.get(asset ?? '');
  expect(script.headers()).toMatchObject({
    'x-content-type-options': 'nosniff',
    'cross-origin-resource-policy': 'same-origin',
    'content-security-policy': "default-src 'none'; base-uri 'none'; frame-ancestors 'none'",
  });

  const api = await request.get(`${API}/api/v1/health/live`);
  expect(api.headers()).toMatchObject({
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'referrer-policy': 'no-referrer',
    'cache-control': 'no-store',
    'content-security-policy':
      "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  });
  // No browser origin may call the API directly: it sends no CORS headers.
  const preflight = await request.fetch(`${API}/api/v1/incidents`, {
    method: 'OPTIONS',
    headers: { origin: APP_ORIGIN, 'access-control-request-method': 'GET' },
  });
  expect(preflight.headers()['access-control-allow-origin']).toBeUndefined();
});

test('every cookie has the flags its job needs', async ({ page }) => {
  // The sign-in transaction (state, nonce, PKCE verifier), set on the way to Keycloak.
  await page.goto('/login');
  await page.getByRole('link', { name: 'Sign in with your organization account' }).click();
  await page.waitForURL(/\/realms\/safetyboard\/protocol\/openid-connect\/auth/);
  const transaction = (await page.context().cookies(APP_ORIGIN)).find(
    (cookie) => cookie.name === '__Host-sb-login',
  );
  expect(transaction).toMatchObject({ httpOnly: true, secure: true, sameSite: 'Lax', path: '/' });
  // It lives for minutes, not the browser session.
  expect(transaction?.expires ?? 0).toBeGreaterThan(Date.now() / 1000);
  expect(transaction?.expires ?? Infinity).toBeLessThan(Date.now() / 1000 + 3600);

  await signIn(page, USERS.alderViewer);
  const cookies = await page.context().cookies(APP_ORIGIN);
  const byName = new Map(cookies.map((cookie) => [cookie.name, cookie]));
  // Consumed by the callback.
  expect(byName.has('__Host-sb-login')).toBe(false);
  for (const cookie of cookies.filter(({ name }) => name.startsWith('__Host-sb-session'))) {
    expect(cookie).toMatchObject({ httpOnly: true, secure: true, sameSite: 'Lax', path: '/' });
  }
  // Readable on purpose (double submit), never sent cross-site.
  expect(byName.get('__Host-sb-csrf')).toMatchObject({
    httpOnly: false,
    secure: true,
    sameSite: 'Strict',
    path: '/',
  });
  // `__Host-` cookies are host-only: no Domain attribute, so no sibling host receives them.
  for (const cookie of cookies) {
    expect(cookie.name.startsWith('__Host-'), cookie.name).toBe(true);
    expect(cookie.domain, cookie.name).toBe(new URL(APP_ORIGIN).hostname);
  }
});
