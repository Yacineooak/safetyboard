# ADR-0002: RustFS instead of MinIO for local S3 storage

- Status: accepted
- Date: 2026-11-28

## Context

Attachments and CSV exports live in S3-compatible object storage. Uploads are validated server-side, and downloads go through short-lived presigned URLs. The original specification names MinIO, but the MinIO community edition is no longer a sound dependency:

- **October 2025:** the project stopped publishing community Docker images.
- **December 2025:** the repository went into maintenance mode.
- **February 2026:** it was archived. Security advisories have been published against the last community release since then.

The release checklist requires no high or critical findings from container scanning (Trivy). An archived, unpatched image would fail that check, or force us to write it off as an accepted risk.

## Decision

- **Local development and CI use RustFS** (`rustfs/rustfs`, Apache-2.0, actively released; 1.0.7 when this was written), pinned by tag and digest.
- **The application never depends on a specific storage product.** It uses AWS SDK v3 against a configurable endpoint with path-style addressing. The same code runs against RustFS locally and Amazon S3 in the Terraform design.
- **Endpoints are configured separately for signing.** The internal endpoint (container network) and the public endpoint (the host the browser uses) are distinct settings, because SigV4 presigned URLs are signed for a specific host.
- **Bucket setup uses the AWS CLI.** A one-shot init container creates the buckets, so it works against any S3-compatible store.

## Consequences

- The bucket setup script is `docker/storage/init.sh` (not `minio-init.sh`), and the compose service is named `storage`.
- RustFS behaviour the code depends on gets integration tests: presigned GET/PUT, expiry and lifecycle rules. Switching stores later should only touch compose files.

## Alternatives considered

- **Garage (AGPL):** mature and actively released. It needs a cluster layout and key/bucket setup through its own CLI before S3 calls work, which adds moving parts to a one-command local stack.
- **Chainguard's MinIO image:** keeps the MinIO name. The free tier only publishes `:latest`, and we would depend on a third party patching an archived project.
- **The last official MinIO image:** known vulnerabilities and no upstream fixes.

## References

- Docker: [MinIO end of life](https://www.docker.com/blog/minio-end-of-life-how-to-stay-patched-and-audit-ready-with-docker-els/)
- InfoQ: [S3 API alternatives after MinIO](https://www.infoq.com/news/2025/12/minio-s3-api-alternatives)
