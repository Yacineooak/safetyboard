// Runs before `pnpm dev`: makes sure the API can start with hot reload. It creates
// apps/api/.env from the demo-only example if missing, and starts the compose Redis service.
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const envFile = path.join(root, 'apps/api/.env');

if (!existsSync(envFile)) {
  copyFileSync(path.join(root, 'apps/api/.env.example'), envFile);
  console.log('dev-setup: created apps/api/.env from apps/api/.env.example (demo-only values).');
}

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

if (!running.includes('redis')) {
  console.log('dev-setup: starting Redis (docker compose service "redis")...');
  compose('up', '-d', '--wait', 'redis');
}
console.log(
  'dev-setup: Redis is up; starting api (http://localhost:4000) and web (http://localhost:3000).',
);
