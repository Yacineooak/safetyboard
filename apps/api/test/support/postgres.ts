import path from 'node:path';

import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import pg from 'pg';

import { POSTGRES_IMAGE } from './images.js';

const INIT_DIR = path.resolve(import.meta.dirname, '../../../../docker/postgres/init');

// Demo-only passwords, like the compose defaults; the container lives for one test file.
const PASSWORDS = {
  postgres: 'demo-only-postgres',
  owner: 'demo-only-owner',
  app: 'demo-only-app',
} as const;

export interface PostgresFixture {
  readonly container: StartedPostgreSqlContainer;
  /** Bypasses RLS: only for arranging and inspecting data from outside the application. */
  readonly superuserUrl: string;
  /** safetyboard_owner: migrations and seed. */
  readonly ownerUrl: string;
  /** safetyboard_app: the API's runtime role. */
  readonly appUrl: string;
}

/**
 * Starts PostgreSQL with the same image and the same bootstrap script as the compose stack
 * (docker/postgres/init): the roles, databases and schema privileges under test are the real
 * ones, not a test-only approximation.
 */
export async function startPostgres(): Promise<PostgresFixture> {
  const container = await new PostgreSqlContainer(POSTGRES_IMAGE)
    .withUsername('postgres')
    .withPassword(PASSWORDS.postgres)
    .withDatabase('postgres')
    .withEnvironment({
      SAFETYBOARD_OWNER_PASSWORD: PASSWORDS.owner,
      SAFETYBOARD_APP_PASSWORD: PASSWORDS.app,
      KEYCLOAK_DB_PASSWORD: 'demo-only-keycloak-db',
    })
    .withCopyDirectoriesToContainer([{ source: INIT_DIR, target: '/docker-entrypoint-initdb.d' }])
    .start();

  const url = (user: string, password: string) =>
    `postgres://${user}:${password}@${container.getHost()}:${String(container.getPort())}/safetyboard`;
  return {
    container,
    superuserUrl: url('postgres', PASSWORDS.postgres),
    ownerUrl: url('safetyboard_owner', PASSWORDS.owner),
    appUrl: url('safetyboard_app', PASSWORDS.app),
  };
}

/** Runs `work` on a dedicated connection, closed afterwards. */
export async function withClient<T>(
  url: string,
  work: (client: pg.Client) => Promise<T>,
): Promise<T> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}

/** The PostgreSQL error a statement fails with (code and message), or undefined if it succeeds. */
export async function failureOf(
  promise: Promise<unknown>,
): Promise<{ code: string | undefined; message: string } | undefined> {
  try {
    await promise;
    return undefined;
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    const code = (error as { code?: unknown }).code;
    return { code: typeof code === 'string' ? code : undefined, message: error.message };
  }
}
