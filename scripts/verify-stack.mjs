// Verifies the running local stack (`docker compose up -d --wait`) end to end:
// container health, the imported Keycloak realm and the claims in issued tokens, database
// roles, schema, seed and row-level security, buckets, every HTTP endpoint, API
// authentication with real tokens from a scripted Authorization Code + PKCE sign-in, the
// background worker (schedules, KPIs, an asynchronous export) and the live event stream.
// Plain Node 24, no dependencies.
// Usage: pnpm stack:verify   (exit code 1 if any check fails)
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const env = { ...readDotEnv(path.join(root, '.env')), ...process.env };
const setting = (name, fallback) => env[name] ?? fallback;

const KEYCLOAK = `http://localhost:${setting('KEYCLOAK_HOST_PORT', '8080')}`;
const REALM = 'safetyboard';
const ISSUER = `${KEYCLOAK}/realms/${REALM}`;
const API = `http://localhost:${setting('API_HOST_PORT', '4000')}`;
const WEB = `http://localhost:${setting('WEB_HOST_PORT', '3000')}`;
const S3 = `http://localhost:${setting('S3_HOST_PORT', '9000')}`;
const MAILPIT = `http://localhost:${setting('MAILPIT_HOST_PORT', '8025')}`;
const APP_ROLES = ['admin', 'manager', 'reporter', 'viewer'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

let failures = 0;

function check(description, passed, detail = '') {
  if (passed) {
    console.log(`  ✓ ${description}`);
  } else {
    failures += 1;
    console.log(`  ✗ ${description}${detail ? ` — ${detail}` : ''}`);
  }
}

function section(title) {
  console.log(`\n${title}`);
}

function readDotEnv(file) {
  if (!existsSync(file)) return {};
  const entries = readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#') && line.includes('='))
    .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]);
  return Object.fromEntries(entries);
}

function compose(...args) {
  return execFileSync('docker', ['compose', ...args], {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

async function http(url, init) {
  const response = await fetch(url, init);
  const text = await response.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = undefined;
  }
  return { status: response.status, headers: response.headers, text, json };
}

// ---------------------------------------------------------------------------------------
section('Containers');
const services = compose('ps', '--all', '--format', 'json')
  .split('\n')
  .filter(Boolean)
  .map((line) => JSON.parse(line));
const byName = new Map(services.map((s) => [s.Service, s]));
for (const name of [
  'postgres',
  'redis',
  'keycloak',
  'storage',
  'mailpit',
  'api',
  'worker',
  'web',
]) {
  const s = byName.get(name);
  check(
    `${name} is running and healthy`,
    s?.State === 'running' && s.Health === 'healthy',
    s ? `${s.State}/${s.Health}` : 'missing',
  );
}
for (const name of ['db-init', 'storage-init']) {
  const init = byName.get(name);
  check(
    `${name} completed with exit code 0`,
    init?.State === 'exited' && init.ExitCode === 0,
    init ? `${init.State}, exit ${init.ExitCode}` : 'missing',
  );
}

// ---------------------------------------------------------------------------------------
section('Keycloak realm');
const realmExport = JSON.parse(
  readFileSync(path.join(root, 'docker/keycloak/realm-export.json'), 'utf8'),
);
const adminToken = (
  await http(`${KEYCLOAK}/realms/master/protocol/openid-connect/token`, {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'password',
      client_id: 'admin-cli',
      username: setting('KEYCLOAK_ADMIN_USERNAME', 'admin'),
      password: setting('KEYCLOAK_ADMIN_PASSWORD', 'demo-only-keycloak-admin'),
    }),
  })
).json?.access_token;
check('admin API token obtained', typeof adminToken === 'string');
// Returns the parsed body of a successful admin API call, or undefined so checks fail cleanly.
const admin = async (p) => {
  const r = await http(`${KEYCLOAK}/admin/realms/${REALM}${p}`, {
    headers: { authorization: `Bearer ${adminToken}` },
  });
  return r.status >= 200 && r.status < 300 ? r.json : undefined;
};

const profile = await admin('/users/profile');
const tenantAttr = profile?.attributes?.find((a) => a.name === 'tenant_id');
check(
  'tenant_id is declared in the user profile, viewable and editable by admins only',
  JSON.stringify(tenantAttr?.permissions) === JSON.stringify({ view: ['admin'], edit: ['admin'] }),
  JSON.stringify(tenantAttr?.permissions),
);

const users = (await admin('/users?briefRepresentation=false&max=200')) ?? [];
const expected = realmExport.users;
check(
  `all ${expected.length} demo users imported`,
  expected.every((e) => users.some((u) => u.username === e.username)),
  `${users.length} found`,
);

// Without these account-client roles the Keycloak account console rejects the user's token.
const [accountClient] = (await admin('/clients?clientId=account')) ?? [];
const missingAccountRoles = [];
for (const user of users) {
  const mapped =
    (await admin(`/users/${user.id}/role-mappings/clients/${accountClient?.id}`)) ?? [];
  const names = mapped.map((r) => r.name);
  if (!['view-profile', 'manage-account'].every((r) => names.includes(r))) {
    missingAccountRoles.push(user.username);
  }
}
check(
  'every demo user can use the account console (view-profile, manage-account)',
  users.length > 0 && missingAccountRoles.length === 0,
  missingAccountRoles.join(', '),
);

const tenants = new Map();
for (const e of expected) {
  const tenantId = e.attributes.tenant_id[0];
  if (!tenants.has(tenantId)) tenants.set(tenantId, new Set());
  for (const role of e.realmRoles) tenants.get(tenantId).add(role);
}
check(
  'exactly two tenants, each with a UUID id',
  tenants.size === 2 && [...tenants.keys()].every((t) => UUID.test(t)),
);
for (const [tenantId, roles] of tenants) {
  check(
    `tenant ${tenantId} has a user for every role`,
    APP_ROLES.every((r) => roles.has(r)),
    [...roles].join(','),
  );
}

const [webClient] = (await admin('/clients?clientId=safetyboard-web')) ?? [];
check('client safetyboard-web exists', Boolean(webClient));
check(
  'safetyboard-web is confidential with Authorization Code only',
  webClient?.publicClient === false &&
    webClient.standardFlowEnabled &&
    !webClient.implicitFlowEnabled &&
    !webClient.directAccessGrantsEnabled &&
    !webClient.serviceAccountsEnabled,
);
check(
  'safetyboard-web requires PKCE S256',
  webClient?.attributes?.['pkce.code.challenge.method'] === 'S256',
);
check(
  'safetyboard-web redirect URIs are exact (no wildcards)',
  webClient?.redirectUris?.length > 0 && webClient.redirectUris.every((u) => !u.includes('*')),
  JSON.stringify(webClient?.redirectUris),
);
const secret = (await admin(`/clients/${webClient?.id}/client-secret`))?.value;
check(
  'client secret placeholder was resolved at import',
  typeof secret === 'string' && !secret.startsWith('${'),
);

const directGrant = await http(`${ISSUER}/protocol/openid-connect/token`, {
  method: 'POST',
  body: new URLSearchParams({
    grant_type: 'password',
    client_id: 'safetyboard-web',
    client_secret: secret ?? '',
    username: expected[0].username,
    password: setting('SAFETYBOARD_DEMO_PASSWORD', 'demo-only-Passw0rd'),
  }),
});
// The same error code is returned for bad client credentials, so also require the reason.
check(
  'password grant is refused for safetyboard-web',
  directGrant.json?.error === 'unauthorized_client' &&
    /direct access grants/i.test(directGrant.json.error_description ?? ''),
  directGrant.text,
);

section('Access token claims (one per demo user)');
for (const e of expected) {
  const user = users.find((u) => u.username === e.username);
  const token = await admin(
    `/clients/${webClient?.id}/evaluate-scopes/generate-example-access-token?scope=openid&userId=${user?.id}`,
  );
  const audiences = [token?.aud].flat();
  const roles = token?.roles ?? [];
  const problems = [
    token?.iss !== ISSUER && `iss=${token?.iss}`,
    !audiences.includes('safetyboard-api') && `aud=${JSON.stringify(token?.aud)}`,
    token?.tenant_id !== e.attributes.tenant_id[0] && `tenant_id=${token?.tenant_id}`,
    JSON.stringify(roles) !== JSON.stringify(e.realmRoles) && `roles=${JSON.stringify(roles)}`,
  ].filter(Boolean);
  check(`${e.username}: iss, aud, tenant_id and roles`, problems.length === 0, problems.join(', '));
}

section('OIDC discovery from inside the compose network');
const discovery = JSON.parse(
  compose(
    'exec',
    '-T',
    'api',
    'node',
    '-e',
    `fetch('http://keycloak:8080/realms/${REALM}/.well-known/openid-configuration').then(r=>r.text()).then(t=>process.stdout.write(t))`,
  ),
);
check('issuer matches the browser-facing URL', discovery.issuer === ISSUER, discovery.issuer);
check(
  'token endpoint and JWKS stay on the internal host',
  discovery.token_endpoint.startsWith('http://keycloak:8080/') &&
    discovery.jwks_uri.startsWith('http://keycloak:8080/'),
);

// ---------------------------------------------------------------------------------------
section('PostgreSQL roles');
// psql inside the postgres container. As `postgres` (superuser, bypasses RLS) to inspect, or
// as one of the application roles over TCP with its password, to test what that role can do.
function psql(sql, { as = 'postgres' } = {}) {
  const password = {
    safetyboard_app: setting('SAFETYBOARD_APP_PASSWORD', 'demo-only-app'),
    safetyboard_owner: setting('SAFETYBOARD_OWNER_PASSWORD', 'demo-only-owner'),
  }[as];
  const login = password ? ['-e', `PGPASSWORD=${password}`] : [];
  const host = password ? ['-h', '127.0.0.1'] : [];
  return compose(
    'exec',
    '-T',
    ...login,
    'postgres',
    'psql',
    ...host,
    '-U',
    as,
    '-d',
    'safetyboard',
    '-v',
    'ON_ERROR_STOP=1',
    '-tA',
    '-F',
    ',',
    '-c',
    sql,
  )
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((line) => line.split(','));
}
// The error psql printed, or '' if the statement succeeded.
function psqlError(sql, options) {
  try {
    psql(sql, options);
    return '';
  } catch (error) {
    return String(error.stderr);
  }
}

const roleRows = psql(
  "select rolname, rolsuper, rolbypassrls, rolcreaterole from pg_roles where rolname in ('safetyboard_owner','safetyboard_app') order by 1",
);
check('safetyboard_owner and safetyboard_app exist', roleRows.length === 2);
for (const [name, superuser, bypassRls, createRole] of roleRows) {
  check(
    `${name} is not superuser, cannot bypass RLS or create roles`,
    superuser === 'f' && bypassRls === 'f' && createRole === 'f',
  );
}
check(
  'safetyboard_app cannot create objects in the application schema',
  psqlError('create table verify_probe(id int)', { as: 'safetyboard_app' }).includes(
    'permission denied for schema public',
  ),
);

// ---------------------------------------------------------------------------------------
section('Database schema and tenant isolation');
const migrations = psql('select name from schema_migrations order by id').map(([name]) => name);
check(
  'migrations have been applied (db-init)',
  migrations.length > 0,
  migrations.join(', ') || 'none',
);
const tables = psql(
  `select c.relname, c.relrowsecurity, c.relforcerowsecurity,
          (select count(*) from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname)
     from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' and c.relname <> 'schema_migrations'
    order by 1`,
);
const unprotected = tables
  .filter(([, enabled, forced, policies]) => enabled !== 't' || forced !== 't' || policies === '0')
  .map(([name]) => name);
check(
  `row-level security is enabled, forced and has a policy on all ${tables.length} tables`,
  tables.length > 0 && unprotected.length === 0,
  unprotected.join(', '),
);

const seededTenants = psql('select id from tenants order by id').map(([id]) => id);
check(
  'the seed created exactly the two realm tenants',
  JSON.stringify(seededTenants) === JSON.stringify([...tenants.keys()].sort()),
  seededTenants.join(', '),
);
const seededUsers = new Map(
  psql('select keycloak_sub, tenant_id, role from users').map(([sub, tenant, role]) => [
    sub,
    `${tenant}/${role}`,
  ]),
);
const unlinked = users
  .filter((user) => {
    const realmUser = expected.find((e) => e.username === user.username);
    return (
      seededUsers.get(user.id) !==
      `${realmUser?.attributes.tenant_id[0]}/${realmUser?.realmRoles[0]}`
    );
  })
  .map((user) => user.username);
check(
  "every Keycloak user has a seeded row with the token's sub, tenant and role",
  users.length > 0 && unlinked.length === 0,
  unlinked.join(', '),
);

const [firstTenant] = [...tenants.keys()];
const [withoutTenant] = psql('select count(*) from incidents', { as: 'safetyboard_app' });
check('safetyboard_app sees no rows without a tenant', withoutTenant?.[0] === '0', withoutTenant);
// One -c string is one implicit transaction, so the transaction-local setting covers both.
const scoped = psql(
  `select set_config('app.tenant_id', '${firstTenant}', true);
   select count(distinct tenant_id), min(tenant_id::text), count(*) from incidents`,
  { as: 'safetyboard_app' },
).at(-1);
check(
  'safetyboard_app sees only the tenant set for its transaction',
  scoped?.[0] === '1' && scoped[1] === firstTenant && Number(scoped[2]) > 0,
  JSON.stringify(scoped),
);
check(
  'safetyboard_app cannot disable row-level security',
  psqlError('alter table incidents disable row level security', {
    as: 'safetyboard_app',
  }).includes('must be owner of table incidents'),
);

// ---------------------------------------------------------------------------------------
section('Object storage');
const buckets = JSON.parse(
  compose(
    'run',
    '--rm',
    '--no-deps',
    '-T',
    '--entrypoint',
    'aws',
    'storage-init',
    's3api',
    'list-buckets',
    '--query',
    'Buckets[].Name',
    '--output',
    'json',
  ),
);
for (const bucket of ['safetyboard-attachments', 'safetyboard-exports']) {
  check(`bucket ${bucket} exists`, buckets.includes(bucket));
  check(
    `bucket ${bucket} refuses anonymous listing`,
    (await http(`${S3}/${bucket}/`)).status === 403,
  );
}
const lifecycle = JSON.parse(
  compose(
    'run',
    '--rm',
    '--no-deps',
    '-T',
    '--entrypoint',
    'aws',
    'storage-init',
    's3api',
    'get-bucket-lifecycle-configuration',
    '--bucket',
    'safetyboard-exports',
    '--output',
    'json',
  ),
);
check(
  'exports expire after one day',
  lifecycle.Rules?.some((r) => r.Status === 'Enabled' && r.Expiration?.Days === 1),
);

// ---------------------------------------------------------------------------------------
section('HTTP endpoints');
check('Mailpit is ready', (await http(`${MAILPIT}/readyz`)).status === 200);
const live = await http(`${API}/api/v1/health/live`);
check(
  'API liveness returns {"status":"ok"}',
  live.status === 200 && live.json?.status === 'ok',
  `${live.status} ${live.text}`,
);
const ready = await http(`${API}/api/v1/health/ready`);
check(
  'API readiness reports Redis and PostgreSQL up',
  ready.status === 200 &&
    ready.json?.info?.redis?.status === 'up' &&
    ready.json?.info?.postgres?.status === 'up',
  `${ready.status} ${ready.text}`,
);
const missing = await http(`${API}/api/v1/verify-stack-missing`, {
  headers: { 'x-request-id': 'verify-stack-1' },
});
check(
  'API errors are RFC 9457 problem documents carrying the request id',
  missing.status === 404 &&
    (missing.headers.get('content-type') ?? '').startsWith('application/problem+json') &&
    missing.headers.get('x-request-id') === 'verify-stack-1' &&
    missing.json?.request_id === 'verify-stack-1' &&
    missing.json?.type?.endsWith('#not-found'),
  `${missing.status} ${missing.text}`,
);
const openapi = await http(`${API}/api/docs/openapi.json`);
check(
  'API serves its OpenAPI 3.0 document',
  openapi.status === 200 && openapi.json?.openapi === '3.0.3',
  String(openapi.status),
);
const webHealth = await http(`${WEB}/api/health`);
check('web liveness answers', webHealth.status === 200, String(webHealth.status));
const signInPage = await http(`${WEB}/login`);
check(
  'web sign-in page renders',
  signInPage.status === 200 && signInPage.text.includes('Sign in to SafetyBoard'),
  String(signInPage.status),
);

// ---------------------------------------------------------------------------------------
section('API authentication (real Keycloak tokens)');
// Signs a demo user in the way the web BFF will: Authorization Code + PKCE (S256) with state
// and nonce, on the confidential web client. The redirect is read, never followed.
async function signIn(username) {
  const b64 = (bytes) => bytes.toString('base64url');
  const verifier = b64(randomBytes(32));
  const state = b64(randomBytes(16));
  const redirectUri = webClient?.redirectUris?.[0] ?? '';
  const authorize = new URL(`${ISSUER}/protocol/openid-connect/auth`);
  authorize.search = new URLSearchParams({
    client_id: 'safetyboard-web',
    response_type: 'code',
    scope: 'openid',
    redirect_uri: redirectUri,
    state,
    nonce: b64(randomBytes(16)),
    code_challenge: b64(createHash('sha256').update(verifier).digest()),
    code_challenge_method: 'S256',
  });
  const page = await fetch(authorize, { redirect: 'manual' });
  const form = /<form[^>]*\bid="kc-form-login"[^>]*>/.exec(await page.text())?.[0];
  const action = form?.match(/action="([^"]+)"/)?.[1]?.replaceAll('&amp;', '&');
  if (!action) return undefined;
  const cookie = page.headers
    .getSetCookie()
    .map((c) => c.split(';', 1)[0])
    .join('; ');
  const login = await fetch(action, {
    method: 'POST',
    redirect: 'manual',
    headers: { cookie },
    body: new URLSearchParams({
      username,
      password: setting('SAFETYBOARD_DEMO_PASSWORD', 'demo-only-Passw0rd'),
      credentialId: '',
    }),
  });
  const callback = new URL(login.headers.get('location') ?? 'about:blank');
  const code = callback.searchParams.get('code');
  if (!code || callback.searchParams.get('state') !== state) return undefined;
  const tokens = await http(`${ISSUER}/protocol/openid-connect/token`, {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
      code_verifier: verifier,
      client_id: 'safetyboard-web',
      client_secret: secret ?? '',
    }),
  });
  return tokens.json;
}
const me = (token) =>
  http(`${API}/api/v1/me`, token ? { headers: { authorization: `Bearer ${token}` } } : {});

const anonymous = await me();
check(
  'GET /api/v1/me without a token is a 401 problem with a Bearer challenge',
  anonymous.status === 401 &&
    anonymous.json?.type?.endsWith('#unauthorized') &&
    anonymous.headers.get('www-authenticate') === 'Bearer realm="safetyboard"',
  `${anonymous.status} ${anonymous.headers.get('www-authenticate')}`,
);

let sample;
for (const e of expected) {
  const user = users.find((u) => u.username === e.username);
  const tokens = await signIn(e.username);
  sample ??= tokens;
  const response = tokens ? await me(tokens.access_token) : undefined;
  check(
    `${e.username}: signs in with PKCE, and the API sees their sub, tenant and roles`,
    response?.status === 200 &&
      response.json?.sub === user?.id &&
      response.json?.tenant_id === e.attributes.tenant_id[0] &&
      JSON.stringify(response.json?.roles) === JSON.stringify(e.realmRoles),
    tokens ? `${response?.status} ${response?.text}` : 'sign-in failed',
  );
}

const authenticated = sample ? await me(sample.access_token) : undefined;
check(
  'authenticated requests count against both the per-IP and the per-user limit',
  authenticated?.headers.get('x-ratelimit-limit-ip') !== null &&
    authenticated?.headers.get('x-ratelimit-limit-user') !== null,
  `ip=${authenticated?.headers.get('x-ratelimit-limit-ip')} user=${authenticated?.headers.get('x-ratelimit-limit-user')}`,
);
// A genuine token whose tenant is switched to the other tenant, keeping the signature.
const [jwtHeader, jwtPayload = '', jwtSignature] = (sample?.access_token ?? '').split('.');
const claims = JSON.parse(Buffer.from(jwtPayload, 'base64url').toString() || '{}');
const otherTenant = [...tenants.keys()].find((tenant) => tenant !== claims.tenant_id);
const tampered = Buffer.from(JSON.stringify({ ...claims, tenant_id: otherTenant })).toString(
  'base64url',
);
check(
  'the edited token really differs from the issued one',
  Boolean(otherTenant) && tampered !== jwtPayload,
);
for (const [description, token] of [
  ['an ID token', sample?.id_token],
  ['a refresh token', sample?.refresh_token],
  ["the master realm's admin token", adminToken],
  ['an access token edited to name the other tenant', `${jwtHeader}.${tampered}.${jwtSignature}`],
]) {
  const rejected = await me(token);
  check(
    `the API rejects ${description} with 401 invalid_token`,
    rejected.status === 401 &&
      (rejected.headers.get('www-authenticate') ?? '').includes('error="invalid_token"'),
    `${rejected.status} ${rejected.headers.get('www-authenticate')}`,
  );
}

// ---------------------------------------------------------------------------------------
section('Web BFF (sign-in, session cookies, CSRF, sign-out)');
// Drives the web app like a browser: one cookie jar per origin, redirects read, not followed.
class CookieJar {
  cookies = new Map();
  store(response) {
    for (const line of response.headers.getSetCookie()) {
      const [pair, ...attributes] = line.split(';').map((part) => part.trim());
      const name = pair.slice(0, pair.indexOf('='));
      const value = pair.slice(pair.indexOf('=') + 1);
      const flags = attributes.map((attribute) => attribute.toLowerCase());
      if (value === '' || flags.includes('max-age=0')) this.cookies.delete(name);
      else this.cookies.set(name, { value, flags });
    }
  }
  header() {
    return [...this.cookies].map(([name, { value }]) => `${name}=${value}`).join('; ');
  }
}
const browserFetch = async (jar, url, init = {}) => {
  const response = await fetch(url, {
    redirect: 'manual',
    ...init,
    headers: { cookie: jar.header(), ...init.headers },
  });
  jar.store(response);
  return response;
};
const webJar = new CookieJar();
const keycloakJar = new CookieJar();
const bffUser = expected[0];
const JWT = /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/;

const signedOutPage = await browserFetch(webJar, `${WEB}/incidents?status=reported`);
check(
  'a signed-out page visit goes to sign in, keeping its path',
  signedOutPage.status === 303 &&
    new URL(signedOutPage.headers.get('location') ?? '', WEB).href ===
      `${WEB}/login?returnTo=%2Fincidents%3Fstatus%3Dreported`,
  `${signedOutPage.status} ${signedOutPage.headers.get('location')}`,
);
const signedOutBff = await browserFetch(webJar, `${WEB}/api/v1/me`);
check(
  'the BFF answers 401 without a session',
  signedOutBff.status === 401 && (await signedOutBff.json()).type?.endsWith('#unauthorized'),
  String(signedOutBff.status),
);

const startSignIn = await browserFetch(webJar, `${WEB}/api/auth/login?returnTo=%2F`);
const authorizeUrl = new URL(startSignIn.headers.get('location') ?? 'about:blank');
const loginCookie = webJar.cookies.get('__Host-sb-login');
check(
  'sign-in goes to Keycloak with PKCE (S256), state, nonce and the exact redirect URI',
  startSignIn.status === 303 &&
    `${authorizeUrl.origin}${authorizeUrl.pathname}` === `${ISSUER}/protocol/openid-connect/auth` &&
    authorizeUrl.searchParams.get('code_challenge_method') === 'S256' &&
    Boolean(authorizeUrl.searchParams.get('code_challenge')) &&
    Boolean(authorizeUrl.searchParams.get('state')) &&
    Boolean(authorizeUrl.searchParams.get('nonce')) &&
    authorizeUrl.searchParams.get('redirect_uri') === `${WEB}/api/auth/callback`,
  `${startSignIn.status} ${authorizeUrl.origin}${authorizeUrl.pathname}`,
);
check(
  'the sign-in attempt is sealed in a short-lived httpOnly cookie',
  ['httponly', 'secure', 'samesite=lax', 'path=/', 'max-age=600'].every((flag) =>
    loginCookie?.flags.includes(flag),
  ),
  loginCookie?.flags.join(' '),
);

const loginForm = await browserFetch(keycloakJar, authorizeUrl);
const loginAction = /<form[^>]*\bid="kc-form-login"[^>]*>/
  .exec(await loginForm.text())?.[0]
  ?.match(/action="([^"]+)"/)?.[1]
  ?.replaceAll('&amp;', '&');
const credentials = loginAction
  ? await browserFetch(keycloakJar, loginAction, {
      method: 'POST',
      body: new URLSearchParams({
        username: bffUser.username,
        password: setting('SAFETYBOARD_DEMO_PASSWORD', 'demo-only-Passw0rd'),
        credentialId: '',
      }),
    })
  : undefined;
const callbackUrl = credentials?.headers.get('location') ?? '';
const finishSignIn = callbackUrl.startsWith(`${WEB}/api/auth/callback?`)
  ? await browserFetch(webJar, callbackUrl)
  : undefined;
check(
  'the callback redeems the code and lands where the user was going',
  finishSignIn?.status === 303 && finishSignIn.headers.get('location') === `${WEB}/`,
  `${finishSignIn?.status} ${finishSignIn?.headers.get('location')}`,
);
const sessionCookies = [...webJar.cookies].filter(([name]) => name.startsWith('__Host-sb-session'));
check(
  'the session cookies are httpOnly, Secure, SameSite=Lax and sealed (no token inside)',
  sessionCookies.length > 0 &&
    sessionCookies.every(
      ([, { value, flags }]) =>
        ['httponly', 'secure', 'samesite=lax', 'path=/'].every((flag) => flags.includes(flag)) &&
        !JWT.test(value),
    ),
  sessionCookies.map(([name, { flags }]) => `${name}: ${flags.join(' ')}`).join(' | '),
);
const readable = [...webJar.cookies].filter(([, { flags }]) => !flags.includes('httponly'));
check(
  'the only cookie scripts can read is the CSRF token, and it is not a token',
  readable.length === 1 &&
    readable[0][0] === '__Host-sb-csrf' &&
    readable[0][1].flags.includes('samesite=strict') &&
    !JWT.test(readable[0][1].value),
  readable.map(([name]) => name).join(', '),
);
check('the sign-in cookie is spent', !webJar.cookies.has('__Host-sb-login'));

const dashboard = await browserFetch(webJar, `${WEB}/`);
const dashboardHtml = await dashboard.text();
check(
  "the dashboard renders the user's name and figures, and no token reaches the page",
  dashboard.status === 200 &&
    dashboardHtml.includes(`${bffUser.firstName} ${bffUser.lastName}`) &&
    dashboardHtml.includes('Open incidents') &&
    !JWT.test(dashboardHtml),
  `${dashboard.status}, JWT in page: ${JWT.test(dashboardHtml)}`,
);
const bffMe = await browserFetch(webJar, `${WEB}/api/v1/me`, {
  headers: { 'sec-fetch-site': 'same-origin' },
});
const bffMeBody = await bffMe.json();
check(
  'browser code reaches the API through the BFF with the session cookie',
  bffMe.status === 200 &&
    bffMeBody.sub === users.find((u) => u.username === bffUser.username)?.id &&
    bffMeBody.tenant_id === bffUser.attributes.tenant_id[0],
  `${bffMe.status} ${JSON.stringify(bffMeBody).slice(0, 120)}`,
);
const embedded = await browserFetch(webJar, `${WEB}/api/v1/me`, {
  headers: { 'sec-fetch-site': 'cross-site' },
});
check('another site cannot read through the BFF (403)', embedded.status === 403);
const csrfToken = webJar.cookies.get('__Host-sb-csrf')?.value ?? '';
const bffPost = (headers) =>
  browserFetch(webJar, `${WEB}/api/v1/incidents`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: '{}',
  });
const refused = [
  await bffPost({ origin: WEB }),
  await bffPost({ origin: 'http://evil.example', 'x-csrf-token': csrfToken }),
  await bffPost({ 'x-csrf-token': csrfToken }),
];
check(
  'state changes need this origin and the CSRF token (403 otherwise)',
  refused.every((response) => response.status === 403),
  refused.map((response) => response.status).join(','),
);
// An empty body: the API refuses it, so nothing is created; the 400 proves it got through.
const accepted = await bffPost({ origin: WEB, 'x-csrf-token': csrfToken });
check(
  'with both, the request reaches the API',
  accepted.status === 400 && (await accepted.json()).type?.endsWith('#validation-error'),
  String(accepted.status),
);

// Every main page renders for a signed-in user, from the API's data, read-only.
const firstIncident = (
  await (
    await browserFetch(webJar, `${WEB}/api/v1/incidents?limit=1`, {
      headers: { 'sec-fetch-site': 'same-origin' },
    })
  ).json()
).items?.[0];
const pages = [
  ['/incidents', 'Every incident reported in your organization.'],
  ['/incidents?status=open&sort=-severity', 'Every incident reported in your organization.'],
  [`/incidents/${firstIncident?.id}`, firstIncident?.reference ?? 'no incident'],
  ['/incidents/new', 'Report an incident'],
  ['/actions?view=all', 'Corrective actions'],
  ['/sites', 'Where your teams work.'],
  ['/people', 'What each role can do'],
  ['/settings', 'Appearance'],
];
const rendered = [];
for (const [path, marker] of pages) {
  const page = await browserFetch(webJar, `${WEB}${path}`);
  const html = await page.text();
  rendered.push([path, page.status === 200 && html.includes(marker) && !JWT.test(html)]);
}
check(
  'the incidents list, an incident, reporting, actions, sites, people and settings render (no token in any)',
  rendered.every(([, passed]) => passed),
  rendered
    .filter(([, passed]) => !passed)
    .map(([path]) => path)
    .join(', '),
);

const signOut = (token) =>
  browserFetch(webJar, `${WEB}/api/auth/logout`, {
    method: 'POST',
    headers: { origin: WEB, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ csrf_token: token }),
  });
const forgedSignOut = await signOut('forged');
check('sign-out refuses a wrong CSRF token', forgedSignOut.status === 403);
const signedOut = await signOut(csrfToken);
const endSession = new URL(signedOut.headers.get('location') ?? 'about:blank');
check(
  'sign-out deletes the cookies and ends the Keycloak session (RP-initiated logout)',
  signedOut.status === 303 &&
    `${endSession.origin}${endSession.pathname}` === `${ISSUER}/protocol/openid-connect/logout` &&
    Boolean(endSession.searchParams.get('id_token_hint')) &&
    endSession.searchParams.get('post_logout_redirect_uri') === `${WEB}/` &&
    webJar.cookies.size === 0,
  `${signedOut.status} ${endSession.pathname}, cookies left: ${[...webJar.cookies.keys()].join(',')}`,
);
const backHome = await browserFetch(keycloakJar, endSession);
check(
  'Keycloak returns to the app without a confirmation page',
  backHome.status === 302 && backHome.headers.get('location') === `${WEB}/`,
  `${backHome.status} ${backHome.headers.get('location')}`,
);
const afterSignOut = await browserFetch(webJar, `${WEB}/api/v1/me`);
check('the BFF answers 401 after sign-out', afterSignOut.status === 401);

// ---------------------------------------------------------------------------------------
section('Domain API (read-only, as the first demo user)');
const asSample = (p) =>
  http(`${API}/api/v1${p}`, { headers: { authorization: `Bearer ${sample?.access_token}` } });
const sampleUser = expected[0];
const sampleTenant = sampleUser.attributes.tenant_id[0];
const foreignTenant = [...tenants.keys()].find((tenant) => tenant !== sampleTenant);

const meWithProfile = await asSample('/me');
const [profileRow] = psql(
  `select id from users where keycloak_sub = '${users.find((u) => u.username === sampleUser.username)?.id}'`,
);
check(
  "GET /me returns the caller's users.id from the seed",
  meWithProfile.status === 200 && meWithProfile.json?.user_id === profileRow?.[0],
  `${meWithProfile.status} ${meWithProfile.json?.user_id}`,
);

const ownIncidents = psql(`select id from incidents where tenant_id = '${sampleTenant}'`)
  .map(([id]) => id)
  .sort();
// Every page of the list (the end-to-end suites add incidents run after run).
const listedIds = [];
let listed;
let nextCursor;
do {
  listed = await asSample(
    `/incidents?limit=100${nextCursor ? `&cursor=${encodeURIComponent(nextCursor)}` : ''}`,
  );
  listedIds.push(...(listed.json?.items ?? []).map((i) => i.id));
  nextCursor = listed.json?.next_cursor;
} while (listed.status === 200 && nextCursor);
check(
  "GET /incidents lists exactly the caller's tenant's incidents",
  listed.status === 200 && JSON.stringify(listedIds.sort()) === JSON.stringify(ownIncidents),
  `${listed.status}, ${listedIds.length} of ${ownIncidents.length}`,
);

const [firstOwn] = ownIncidents;
const detail = await asSample(`/incidents/${firstOwn}`);
const timeline = await asSample(`/incidents/${firstOwn}/timeline`);
check(
  'an incident has its workflow moves and its timeline',
  detail.status === 200 &&
    Array.isArray(detail.json?.allowed_transitions) &&
    timeline.status === 200 &&
    Array.isArray(timeline.json?.items),
  `${detail.status} ${timeline.status}`,
);

const [foreignIncident] = psql(
  `select id from incidents where tenant_id = '${foreignTenant}' limit 1`,
);
const foreign = await asSample(`/incidents/${foreignIncident?.[0]}`);
check(
  "another tenant's incident is a 404, like one that does not exist",
  foreign.status === 404 && foreign.json?.type?.endsWith('#not-found'),
  String(foreign.status),
);

const pageOne = await asSample('/actions?limit=2');
const pageTwo = pageOne.json?.next_cursor
  ? await asSample(`/actions?limit=2&cursor=${encodeURIComponent(pageOne.json.next_cursor)}`)
  : undefined;
check(
  'corrective actions page with a cursor, without repeats',
  pageOne.status === 200 &&
    pageTwo?.status === 200 &&
    !pageTwo.json.items.some((a) => pageOne.json.items.some((b) => b.id === a.id)),
  `${pageOne.status} ${pageTwo?.status}`,
);

const sites = await asSample('/sites');
const members = await asSample('/users');
check(
  'sites and members of the tenant are listed, members without emails',
  sites.status === 200 &&
    sites.json?.items?.length > 0 &&
    members.status === 200 &&
    members.json?.items?.every((u) => !('email' in u)),
  `${sites.status} ${members.status}`,
);

// ---------------------------------------------------------------------------------------
section('Background worker');
const redisCli = (...args) => compose('exec', '-T', 'redis', 'redis-cli', ...args).trim();
const schedulers = ['kpi-aggregate', 'overdue-reminders', 'maintenance'].map(
  (queue) => `bull:${queue}:repeat:${queue}-nightly`,
);
check(
  'the nightly KPI, reminder and maintenance schedules are registered',
  redisCli('EXISTS', ...schedulers) === String(schedulers.length),
);
// The worker aggregates today's KPIs for every tenant when it starts.
const today = new Date().toISOString().slice(0, 10);
const kpiTenants = async () => {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const rows = psql(`select tenant_id from kpi_daily where day = '${today}' order by 1`);
    if (rows.length >= seededTenants.length) return rows.map(([id]) => id);
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return [];
};
check(
  "today's KPIs exist for every tenant",
  JSON.stringify(await kpiTenants()) === JSON.stringify(seededTenants),
);
const kpis = await asSample(`/kpis?from=${today}&to=${today}`);
check(
  "GET /kpis returns the caller's tenant's day",
  kpis.status === 200 && kpis.json?.items?.length === 1 && kpis.json.items[0].day === today,
  `${kpis.status} ${kpis.text.slice(0, 200)}`,
);

// ---------------------------------------------------------------------------------------
section('Live events');
// Opens the stream, reads until the server says it is subscribed, then disconnects.
const events = new AbortController();
const stream = await fetch(`${API}/api/v1/events`, {
  headers: { authorization: `Bearer ${sample?.access_token}` },
  signal: events.signal,
}).catch(() => undefined);
let received = '';
if (stream?.body) {
  const reader = stream.body.pipeThrough(new TextDecoderStream()).getReader();
  const deadline = setTimeout(() => events.abort(), 5_000);
  try {
    while (!received.includes(': ready\n\n')) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value;
    }
  } catch {
    // Aborted after the deadline; the check below reports what arrived.
  }
  clearTimeout(deadline);
  events.abort();
}
check(
  'GET /events streams text/event-stream and reports when it is subscribed',
  stream?.status === 200 &&
    (stream.headers.get('content-type') ?? '').startsWith('text/event-stream') &&
    received.startsWith('retry: ') &&
    received.includes(': ready\n\n'),
  `${stream?.status} ${JSON.stringify(received.slice(0, 80))}`,
);

// ---------------------------------------------------------------------------------------
section('Object storage through the API');
// One real export, built by the worker: the only way to prove that download URLs are signed
// for the address a browser uses (S3_PUBLIC_ENDPOINT) while the worker stores at storage:9000.
// It leaves audit entries and a file the exports bucket deletes after a day. Attachments are
// not uploaded, so the demo incidents stay as seeded.
const requested = await http(`${API}/api/v1/exports/incidents`, {
  method: 'POST',
  headers: {
    authorization: `Bearer ${sample?.access_token}`,
    'content-type': 'application/json',
  },
  body: JSON.stringify({ status: ['closed'] }),
});
check(
  'an admin can request a CSV export, which is queued',
  requested.status === 202 && requested.json?.status === 'queued' && UUID.test(requested.json.id),
  `${requested.status} ${requested.text.slice(0, 200)}`,
);
const exportStatus = async (id) => {
  for (let attempt = 0; attempt < 60 && id; attempt += 1) {
    const status = await asSample(`/exports/${id}`);
    if (status.status !== 200 || ['completed', 'failed'].includes(status.json?.status)) {
      return status;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return undefined;
};
const exported = await exportStatus(requested.json?.id);
const exportUrl = exported?.json?.url ?? '';
check(
  'the worker completes the export',
  exported?.status === 200 &&
    exported.json?.status === 'completed' &&
    exported.json.progress === 100 &&
    Number.isInteger(exported.json.rows),
  `${exported?.status} ${exported?.text.slice(0, 200)}`,
);
check(
  'the export URL is presigned for the browser-facing storage address',
  exportUrl.startsWith(`${S3}/safetyboard-exports/${sampleTenant}/exports/`) &&
    exportUrl.includes('X-Amz-Signature='),
  exportUrl.slice(0, 80),
);
const csvResponse = exportUrl ? await http(exportUrl) : undefined;
check(
  'the CSV downloads from the host with one line per exported incident',
  csvResponse?.status === 200 &&
    (csvResponse.headers.get('content-disposition') ?? '').startsWith('attachment;') &&
    csvResponse.text.trimEnd().split('\r\n').length === Number(exported?.json?.rows) + 1,
  `${csvResponse?.status}`,
);
const unsigned = exportUrl ? await http(exportUrl.split('?')[0]) : undefined;
check(
  'the same object is refused without the signature',
  unsigned?.status === 403,
  String(unsigned?.status),
);

console.log(failures === 0 ? '\nAll checks passed.' : `\n${failures} check(s) failed.`);
process.exitCode = failures === 0 ? 0 : 1;
