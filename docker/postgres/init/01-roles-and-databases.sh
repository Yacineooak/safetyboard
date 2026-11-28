#!/bin/sh
# Runs once, when the postgres container starts with an empty data volume.
#
# Creates the databases and the least-privilege login roles. Tables, grants and the
# Row-Level Security policies are created by the API's migrations (M3), which run as
# safetyboard_owner. A non-superuser cannot create roles, so the roles must exist first.
set -eu

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres \
  -v owner_password="$SAFETYBOARD_OWNER_PASSWORD" \
  -v app_password="$SAFETYBOARD_APP_PASSWORD" \
  -v keycloak_password="$KEYCLOAK_DB_PASSWORD" <<'SQL'
-- Owns the application schema and runs migrations. Owning a table does not exempt it from
-- policies because migrations FORCE row-level security on every tenant table.
CREATE ROLE safetyboard_owner
  LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOREPLICATION
  PASSWORD :'owner_password';

-- Used by the API and worker at runtime: owns nothing, cannot bypass RLS, and only
-- receives the table privileges that migrations grant explicitly.
CREATE ROLE safetyboard_app
  LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOREPLICATION NOINHERIT
  PASSWORD :'app_password';

CREATE ROLE keycloak
  LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOREPLICATION
  PASSWORD :'keycloak_password';

CREATE DATABASE safetyboard OWNER safetyboard_owner;
CREATE DATABASE keycloak OWNER keycloak;

REVOKE ALL ON DATABASE safetyboard FROM PUBLIC;
REVOKE ALL ON DATABASE keycloak FROM PUBLIC;
GRANT CONNECT ON DATABASE safetyboard TO safetyboard_app;
SQL

# Only the owner may create objects in the application schema.
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname safetyboard <<'SQL'
ALTER SCHEMA public OWNER TO safetyboard_owner;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO safetyboard_app;
SQL
