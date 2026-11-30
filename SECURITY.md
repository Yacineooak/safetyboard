# Security policy

SafetyBoard is a reference implementation that holds synthetic data only. Every credential in this repository is demo-only (`demo-only-*`) and must be replaced in any real deployment.

## Reporting a vulnerability

Please do not open a public issue.

- **Preferred:** report it privately through GitHub's **Report a vulnerability** form on this repository's Security tab.
- **Otherwise:** contact the maintainer through their GitHub profile.

Include the affected version, how to reproduce it and the impact you expect. You should get an answer within a week.

## Supported versions

| Version | Supported |
| ------- | --------- |
| 1.1.x   | yes       |
| < 1.1   | no        |

## Source review (2026-11-30, v1.1.0)

Every trust boundary was reviewed in the source before the first public release: authentication and
authorization, tenant isolation, the domain endpoints, files and exports, jobs and live events, the BFF,
and the infrastructure and CI. Each finding was confirmed against the code before it was fixed. None was
critical or high, and v1.1.0 fixes all of them, each with a regression test
([CHANGELOG](CHANGELOG.md#110---2026-11-30), under Security):

- **Medium:** an open redirect after sign-in, through a dot segment in the return path.
- **Medium:** request bodies buffered in the BFF before the session check.
- **Medium:** event-stream resources leaked when a client left early.
- **Low:** a cross-tenant activity count, from timeline ids.
- **Low:** CSV formulas after an inner separator.
- **Low:** browser-chosen request ids in the audit trail.
- **Informational:** a browser-chosen client address for the per-IP rate limit.

## Scans at the release (2026-11-29, v1.0.0)

| Scanner                                | Scope                                              | Result                                                                                                                                          |
| -------------------------------------- | -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm audit --prod --audit-level high` | production dependencies                            | no known vulnerabilities                                                                                                                        |
| Trivy 0.76.2 `fs`                      | `pnpm-lock.yaml` (production), secrets in the tree | 0 high or critical findings                                                                                                                     |
| Trivy 0.76.2 `config`                  | `docker/*.Dockerfile`                              | 0 high or critical misconfigurations                                                                                                            |
| Trivy 0.76.2 `image`                   | `safetyboard-api`, `safetyboard-web`               | 0 fixable high or critical findings, after npm was removed from the runtime images                                                              |
| gitleaks 8.30.1                        | the full git history                               | no leaks (two narrow allowlists, described in [docs/ci.md](docs/ci.md))                                                                         |
| Checkov 3.4.11                         | `infra/terraform`                                  | 561 passed, 0 failed, 22 skipped as accepted risks                                                                                              |
| TFLint 0.66.0 with the AWS ruleset     | `infra/terraform`                                  | no issues                                                                                                                                       |
| axe (WCAG 2.1 A/AA)                    | every main page, both themes, desktop and phone    | 0 serious or critical violations                                                                                                                |
| CodeQL (`security-extended`)           | TypeScript and workflows                           | **not run yet**: code scanning needs a public repository or GitHub Advanced Security. It runs on the first push after the repository is public. |

The same scans run on every pull request and weekly ([docs/ci.md](docs/ci.md)).

## Accepted risks

Written down, each with its justification:

- **Checkov skips:** [docs/infrastructure.md](docs/infrastructure.md#accepted-risks).
- **Requirements not met:** in the [ASVS checklist](docs/asvs-checklist.md), which lists what is not met and why:
  - multi-factor authentication;
  - a password blocklist and breached-password check;
  - malware scanning of uploads.
- **Residual risks per abuse case:** in the [threat model](docs/threat-model.md).

## How the application is hardened

- **Tenant isolation:** PostgreSQL row-level security, forced, with a runtime role that cannot bypass it ([ADR-0004](docs/adr/0004-tenant-isolation-postgres-rls.md)).
- **Tokens:** never in the browser. The BFF keeps them in sealed httpOnly cookies ([ADR-0012](docs/adr/0012-tokens-stay-out-of-the-browser.md)).
- **Content-Security-Policy:** a fresh nonce per request, with security headers on every response ([ADR-0011](docs/adr/0011-content-security-policy.md)).
- **Logs:** an allowlist of logged fields, and redaction of tokens, credentials and emails.
- **Audit:** an append-only trail, enforced by the database.
