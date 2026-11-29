import { createHash, randomBytes } from 'node:crypto';
import path from 'node:path';

import { GenericContainer, type StartedTestContainer, Wait } from 'testcontainers';

import { KEYCLOAK_IMAGE } from './images.js';

export const REALM_EXPORT = path.resolve(
  import.meta.dirname,
  '../../../../docker/keycloak/realm-export.json',
);

/** Demo-only values, the compose defaults. The container lives for one test file. */
export const KEYCLOAK_SECRETS = {
  adminUsername: 'admin',
  adminPassword: 'demo-only-keycloak-admin',
  webClientSecret: 'demo-only-web-client-secret',
  demoPassword: 'demo-only-Passw0rd',
} as const;

/** The issuer tokens carry, as in the compose stack: the browser-facing URL. */
export const KEYCLOAK_ISSUER = 'http://localhost:8080/realms/safetyboard';
const FRONTEND = 'http://localhost:8080';

export interface KeycloakFixture {
  readonly container: StartedTestContainer;
  /** Where the test reaches Keycloak: the mapped port, like the API's back-channel host. */
  readonly baseUrl: string;
  readonly jwksUrl: string;
}

/**
 * How long Keycloak may take to start and import the realm. Its first start is slow, and slower
 * still while the other integration suites start their containers in parallel.
 */
export const KEYCLOAK_STARTUP_TIMEOUT_MS = 240_000;

/**
 * Keycloak with the same image, the same realm export and the same hostname settings as the
 * compose stack: tokens carry the `localhost:8080` issuer while every call goes to another
 * address, exactly like the API reaching `keycloak:8080` over the compose network.
 */
export async function startKeycloak(): Promise<KeycloakFixture> {
  const container = await new GenericContainer(KEYCLOAK_IMAGE)
    .withCommand(['start-dev', '--import-realm'])
    .withEnvironment({
      KC_HOSTNAME: FRONTEND,
      KC_HOSTNAME_BACKCHANNEL_DYNAMIC: 'true',
      KC_HEALTH_ENABLED: 'true',
      KC_BOOTSTRAP_ADMIN_USERNAME: KEYCLOAK_SECRETS.adminUsername,
      KC_BOOTSTRAP_ADMIN_PASSWORD: KEYCLOAK_SECRETS.adminPassword,
      SAFETYBOARD_WEB_CLIENT_SECRET: KEYCLOAK_SECRETS.webClientSecret,
      SAFETYBOARD_DEMO_PASSWORD: KEYCLOAK_SECRETS.demoPassword,
    })
    .withCopyFilesToContainer([
      { source: REALM_EXPORT, target: '/opt/keycloak/data/import/safetyboard-realm.json' },
    ])
    .withExposedPorts(8080, 9000)
    .withWaitStrategy(Wait.forHttp('/health/ready', 9000).forStatusCode(200))
    .withStartupTimeout(KEYCLOAK_STARTUP_TIMEOUT_MS)
    .start();

  const baseUrl = `http://${container.getHost()}:${String(container.getMappedPort(8080))}`;
  return {
    container,
    baseUrl,
    jwksUrl: `${baseUrl}/realms/safetyboard/protocol/openid-connect/certs`,
  };
}

export interface TokenSet {
  readonly access_token: string;
  readonly id_token: string;
  readonly refresh_token: string;
}

const base64url = (bytes: Buffer) => bytes.toString('base64url');

/** `name=value` pairs of every Set-Cookie header, for the next request's Cookie header. */
function cookiesOf(response: Response): string {
  return response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(';', 1)[0])
    .join('; ');
}

/**
 * Signs a demo user in the way the web BFF will (M8): Authorization Code with PKCE (S256),
 * `state` and `nonce`, against the confidential `safetyboard-web` client and its registered
 * redirect URI. The login form is submitted directly; the redirect is read, never followed.
 */
export async function signIn(
  keycloak: KeycloakFixture,
  username: string,
  password: string = KEYCLOAK_SECRETS.demoPassword,
): Promise<TokenSet> {
  const realm = `${keycloak.baseUrl}/realms/safetyboard/protocol/openid-connect`;
  const redirectUri = 'http://localhost:3000/api/auth/callback';
  const verifier = base64url(randomBytes(32));
  const state = base64url(randomBytes(16));
  const authorize = new URL(`${realm}/auth`);
  authorize.search = new URLSearchParams({
    client_id: 'safetyboard-web',
    response_type: 'code',
    scope: 'openid',
    redirect_uri: redirectUri,
    state,
    nonce: base64url(randomBytes(16)),
    code_challenge: base64url(createHash('sha256').update(verifier).digest()),
    code_challenge_method: 'S256',
  }).toString();

  const loginPage = await fetch(authorize, { redirect: 'manual' });
  const html = await loginPage.text();
  const action = /<form[^>]*\bid="kc-form-login"[^>]*>/
    .exec(html)?.[0]
    .match(/action="([^"]+)"/)?.[1];
  if (loginPage.status !== 200 || action === undefined) {
    throw new Error(`Keycloak did not show its login form (HTTP ${String(loginPage.status)})`);
  }
  // Keycloak builds the form URL from its frontend hostname; send it to the mapped port.
  const formUrl = action.replaceAll('&amp;', '&').replace(FRONTEND, keycloak.baseUrl);

  const login = await fetch(formUrl, {
    method: 'POST',
    redirect: 'manual',
    headers: { cookie: cookiesOf(loginPage) },
    body: new URLSearchParams({ username, password, credentialId: '' }),
  });
  const location = login.headers.get('location');
  const callback = location === null ? undefined : new URL(location);
  const code = callback?.searchParams.get('code');
  if (
    login.status !== 302 ||
    code === null ||
    code === undefined ||
    callback?.searchParams.get('state') !== state
  ) {
    throw new Error(`Sign-in as ${username} failed (HTTP ${String(login.status)})`);
  }

  const tokens = await fetch(`${realm}/token`, {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
      code_verifier: verifier,
      client_id: 'safetyboard-web',
      client_secret: KEYCLOAK_SECRETS.webClientSecret,
    }),
  });
  if (tokens.status !== 200) {
    throw new Error(`Code exchange for ${username} failed (HTTP ${String(tokens.status)})`);
  }
  return (await tokens.json()) as TokenSet;
}

/** A token of the master realm's admin-cli client: valid Keycloak, wrong issuer and audience. */
export async function masterAdminToken(keycloak: KeycloakFixture): Promise<string> {
  const response = await fetch(`${keycloak.baseUrl}/realms/master/protocol/openid-connect/token`, {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'password',
      client_id: 'admin-cli',
      username: KEYCLOAK_SECRETS.adminUsername,
      password: KEYCLOAK_SECRETS.adminPassword,
    }),
  });
  return ((await response.json()) as { access_token: string }).access_token;
}
