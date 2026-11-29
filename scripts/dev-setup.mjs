// Runs before `pnpm dev`: makes sure the API and the web BFF can start with hot reload. It
// creates apps/api/.env and apps/web/.env.local from their demo-only examples (or adds variables
// the examples gained since), starts the compose PostgreSQL, Redis, Keycloak, storage and Mailpit
// services (the API verifies tokens against Keycloak's keys and stores files in the buckets; the
// web app signs users in at Keycloak; `pnpm dev:worker` sends mail through Mailpit), then applies
// migrations and the demo seed.
import { execFileSync, execSync } from 'node:child_process';
import { appendFileSync, copyFileSync, existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');

/** `KEY=value` lines of a dotenv file, in order. */
function assignments(file) {
  return readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .filter((line) => /^[A-Z][A-Z0-9_]*=/.test(line));
}

/** Creates `target` from `example`, or adds the variables `example` gained since. */
function syncEnv(target, example) {
  const [targetFile, exampleFile] = [path.join(root, target), path.join(root, example)];
  if (!existsSync(targetFile)) {
    copyFileSync(exampleFile, targetFile);
    console.log(`dev-setup: created ${target} from ${example} (demo-only values).`);
    return;
  }
  // Keep every existing value; only add variables that are new in the example.
  const present = new Set(assignments(targetFile).map((line) => line.slice(0, line.indexOf('='))));
  const missing = assignments(exampleFile).filter(
    (line) => !present.has(line.slice(0, line.indexOf('='))),
  );
  if (missing.length > 0) {
    appendFileSync(
      targetFile,
      `\n# Added by dev-setup from ${example} (demo-only values).\n${missing.join('\n')}\n`,
    );
    const names = missing.map((line) => line.slice(0, line.indexOf('=')));
    console.log(`dev-setup: added ${names.join(', ')} to ${target}.`);
  }
}

syncEnv('apps/api/.env', 'apps/api/.env.example');
syncEnv('apps/web/.env.local', 'apps/web/.env.example');

function compose(...args) {
  return execFileSync('docker', ['compose', ...args], {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

let running;
try {
  running = compose('ps', '--status', 'running', '--format', '{{.Service}}')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
} catch (error) {
  console.error(
    'dev-setup: Docker is not reachable. Start Docker Desktop (or the Docker engine) and retry.',
  );
  console.error(String(error.stderr ?? error.message).trim());
  process.exit(1);
}

// The containerised api/web listen on the same host ports as the dev servers.
const conflicts = running.filter((service) => service === 'api' || service === 'web');
if (conflicts.length > 0) {
  console.error(
    `dev-setup: the ${conflicts.join(' and ')} container${conflicts.length > 1 ? 's are' : ' is'} ` +
      'using the dev ports (4000/3000). Stop with: ' +
      `docker compose stop ${conflicts.join(' ')}`,
  );
  process.exit(1);
}

const needed = ['postgres', 'redis', 'keycloak', 'storage', 'storage-init', 'mailpit'].filter(
  (service) => !running.includes(service),
);
if (needed.length > 0) {
  console.log(`dev-setup: starting ${needed.join(', ')} (docker compose)...`);
  compose('up', '-d', '--wait', ...needed);
}

// Both commands are idempotent: they apply pending migrations and seed missing demo tenants.
for (const command of ['pnpm db:migrate', 'pnpm db:seed']) {
  execSync(command, { cwd: root, stdio: 'inherit' });
}
console.log(
  'dev-setup: the services are up; starting api (http://localhost:4000) and web (http://localhost:3000).',
);
