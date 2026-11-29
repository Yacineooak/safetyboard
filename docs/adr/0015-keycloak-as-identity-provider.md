# ADR-0015: Keycloak as the identity provider

- Status: accepted
- Date: 2026-11-29

## Context

SafetyBoard needs:

- users who belong to exactly one tenant;
- four roles (admin, manager, reporter, viewer);
- OIDC sign-in with Authorization Code + PKCE for the web BFF;
- access tokens the API can verify offline (JWKS);
- refresh token rotation, RP-initiated logout and brute-force protection.

The whole system must run from `docker compose up` with seeded demo users, offline, with no account anywhere.

## Options

|                                                                   | **Keycloak**                                      | Hosted IdP (Auth0, Okta, Entra ID, Cognito) | Other self-hosted (ZITADEL, Authentik, Ory) | Build it in the API             |
| ----------------------------------------------------------------- | ------------------------------------------------- | ------------------------------------------- | ------------------------------------------- | ------------------------------- |
| Runs locally in compose, offline                                  | yes                                               | no: needs an account and the internet       | yes                                         | yes                             |
| Configuration as code                                             | realm export, imported at start                   | per-vendor APIs or Terraform providers      | varies                                      | the code                        |
| `tenant_id` and `roles` claims                                    | user attribute and protocol mappers               | custom claims / actions (vendor-specific)   | supported, each its own way                 | trivial                         |
| OIDC certification, PKCE, rotation, logout, brute-force detection | yes                                               | yes                                         | mostly                                      | every piece to write and secure |
| Operating it                                                      | a JVM service and its database to run and upgrade | none                                        | a service to run                            | everything                      |

## Decision

Keycloak:

- **In the repository:** the realm lives in `docker/keycloak/realm-export.json`, with the clients, roles, mappers, password policy, brute-force settings, lifetimes and the demo users with fixed ids.
- **Dependencies on Keycloak:**
  - the API depends only on standard OIDC: the issuer, its JWKS, and the `tenant_id` and `roles` claims (ADR-0005);
  - the web BFF depends only on a standard confidential OIDC client (ADR-0009).

## Consequences

- **Swappable:** another provider works if it issues RS256 access tokens with the `safetyboard-api` audience and the two claims. Nothing in the code is specific to Keycloak beyond the realm file and the local URLs.
- **The local stack carries a JVM service:** Keycloak in development mode (`start-dev`) and its own database. That is a few hundred megabytes of memory, and the slowest container to start.
- **Upgrades:** realm exports may need migrating between Keycloak major versions.
- **Gaps in the demo realm** (recorded in the [ASVS checklist](../asvs-checklist.md)), each enabled by configuration in a deployment:
  - multi-factor authentication;
  - a password blocklist;
  - a breached-password check.

## Alternatives considered

- **A hosted provider:** less to operate, and the right call for many production teams. It would make the demo depend on an external account, and the realm would stop being reviewable as one file.
- **Another self-hosted provider:** a fair alternative. Keycloak was chosen for its maturity, its realm-as-code import and its long-standing OIDC certification.
- **Authentication inside the API:** rejected. Passwords, sessions, rotation and brute-force detection are exactly what should not be reinvented in an application.
