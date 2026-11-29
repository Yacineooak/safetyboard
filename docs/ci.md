# Continuous integration and security scanning

Every pull request runs the workflows below; `main` runs them again after the merge. Actions are pinned by full commit SHA. Scanners that ship as images (gitleaks, Trivy) run from images pinned by digest, not from third-party actions.

| Workflow                                                | What it checks                                                                                                                                                                   | Fails on                                                              |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| [`ci.yml`](../.github/workflows/ci.yml)                 | Lint, typecheck, unit and integration tests, coverage, `pnpm audit --prod`; the compose stack and `pnpm stack:verify`                                                            | any error, coverage under the thresholds, a high or critical advisory |
| [`e2e.yml`](../.github/workflows/e2e.yml)               | Playwright and axe against the compose stack                                                                                                                                     | any failed test; traces, videos and container logs are uploaded       |
| [`security.yml`](../.github/workflows/security.yml)     | gitleaks over the whole git history; Trivy on the dependencies, secrets and Dockerfiles; Trivy on both images, with a CycloneDX SBOM of each; dependency review on pull requests | any finding of high or critical severity, any secret                  |
| [`codeql.yml`](../.github/workflows/codeql.yml)         | CodeQL `security-extended` on the TypeScript and on the workflows themselves                                                                                                     | results go to the repository's code scanning alerts                   |
| [`lighthouse.yml`](../.github/workflows/lighthouse.yml) | Lighthouse on the sign-in page and on signed-in pages after a scripted Keycloak sign-in ([lighthouse.md](lighthouse.md))                                                         | a median score under the targets                                      |
| [`terraform.yml`](../.github/workflows/terraform.yml)   | `terraform fmt`, `validate`, tflint and checkov on `infra/terraform` ([infrastructure.md](infrastructure.md))                                                                    | any finding not listed as an accepted risk                            |

`security.yml` and `codeql.yml` also run weekly, for advisories published against code that has not changed. Dependabot proposes npm, GitHub Actions and Docker base-image updates every week.

**While the repository is private,** two jobs skip themselves with a notice instead of failing:

- **CodeQL**, because code scanning on private repositories needs GitHub Advanced Security, and CodeQL's terms allow its free use on public code;
- **dependency review**, which needs the same, for the dependency graph API.

Trivy's lockfile scan and `pnpm audit` still cover vulnerable dependencies. Both jobs run as soon as the repository is public.

## Running the scans locally

The same images CI uses, from the repository root (Docker Desktop running):

```sh
# Secrets in the git history (allowlists in .gitleaks.toml)
docker run --rm -v "$PWD:/repo" ghcr.io/gitleaks/gitleaks:v8.30.1 git /repo --redact --no-banner

# Dependencies and secrets, then the Dockerfiles
docker run --rm -v "$PWD:/src" ghcr.io/aquasecurity/trivy:0.76.2 fs --scanners vuln,secret --severity HIGH,CRITICAL --ignore-unfixed /src
docker run --rm -v "$PWD:/src" ghcr.io/aquasecurity/trivy:0.76.2 config --severity HIGH,CRITICAL /src/docker

# The images compose built
docker run --rm -v /var/run/docker.sock:/var/run/docker.sock ghcr.io/aquasecurity/trivy:0.76.2 image --severity HIGH,CRITICAL --ignore-unfixed safetyboard-api:local
```

- **Windows (Git Bash):** prefix these commands with `MSYS_NO_PATHCONV=1`, so the container paths are not rewritten.
- **Lighthouse:** `pnpm lighthouse`, with the stack up.
- **Terraform:** see [infrastructure.md](infrastructure.md).

## What the first scans found, and what was done

- **Vulnerable npm in the images.** Trivy found six high-severity advisories in both images: `undici` and `brace-expansion` in the npm that ships inside the Node.js base image. The containers only run `node`, so the Dockerfiles now delete npm, npx, corepack and yarn from the runtime stage. Both images are now clean of fixable high and critical findings.
- **Secret-shaped false positives.** gitleaks flagged 27 strings in the history:
  - the demo users' Keycloak ids, which are public UUIDs;
  - synthetic JWT-shaped test strings.

  `.gitleaks.toml` allowlists exactly those. Each allowlist needs both its file path and its pattern to match. The synthetic tokens are recognised by their signature segment, which is base64 for the word "signature". A new synthetic test token should follow the same convention, so a real token in a test file is still caught.

- **Clean scans:** the dependencies in `pnpm-lock.yaml` (production) and the Dockerfiles needed no change.

## Supply chain choices

- **Pinned versions:** every package is pinned in `pnpm-lock.yaml`, and pnpm refuses releases younger than 24 hours. Images are pinned by tag and digest.
- **Lighthouse CI** runs through `pnpm dlx @lhci/cli@0.16.1`, at an exact version but outside the lockfile. Its dependency tree (Lighthouse → Sentry → OpenTelemetry) gave Vitest a second peer variant. jest-dom's matcher types then attached to the wrong one, and the web image's type check failed. Puppeteer, which the sign-in script needs, is an ordinary pinned dev dependency.
- **SBOMs:** each `security.yml` run publishes a CycloneDX inventory of each image, as the `sbom` artifact for 30 days.
