# Infrastructure (AWS, Terraform)

> **This repository deploys nothing.** The Terraform under `infra/terraform/` is checked in CI
> only: `terraform fmt -check`, `terraform init -backend=false` + `terraform validate`, TFLint
> and Checkov ([terraform.yml](../.github/workflows/terraform.yml)). No workflow has AWS
> credentials, none runs `plan` or `apply`, and no SafetyBoard environment exists on AWS.

It describes one way to run the app on AWS: the same containers as the local stack, on ECS
Fargate, with managed PostgreSQL, Valkey (the Redis protocol) and S3. The OIDC provider stays
external (an `oidc_issuer` input); Keycloak is not deployed.

- [Layout](#layout)
- [Architecture](#architecture)
- [What each module creates](#what-each-module-creates)
- [How envs/example wires them](#how-envsexample-wires-them)
- [Variables an operator sets](#variables-an-operator-sets)
- [Secrets filled out of band](#secrets-filled-out-of-band)
- [First deployment, in order](#first-deployment-in-order)
- [Estimated monthly cost](#estimated-monthly-cost)
- [Accepted risks](#accepted-risks)
- [Follow-ups](#follow-ups)
- [Validation results](#validation-results)

## Layout

```text
infra/terraform/
├─ .tflint.hcl                 TFLint: every Terraform rule, the AWS ruleset 0.50.0
├─ envs/example/               wires the modules (versions, main, secrets, variables, outputs)
└─ modules/
   ├─ network/                 VPC, 3 subnet tiers, NAT, flow logs, S3 gateway endpoint
   ├─ database/                RDS for PostgreSQL
   ├─ cache/                   ElastiCache for Valkey
   ├─ storage/                 S3 buckets (attachments, exports, logs), app access policy
   ├─ registry/                ECR repositories
   ├─ cluster/                 ECS cluster, Service Connect namespace
   ├─ alb/                     public ALB, listeners, WAF
   ├─ service/                 one ECS Fargate workload (used 4 times)
   └─ kms/                     one customer managed key (used 6 times)
```

Versions: Terraform `~> 1.17` (CI runs 1.17.2), AWS provider `~> 6.74` (6.74.0 in the lock
file), random `~> 3.9` (3.9.1). Terraform 1.11 or later is required anyway: secrets are written
through write-only arguments.

## Architecture

```mermaid
flowchart LR
  browser([Browser])
  idp([OIDC provider<br/>external])
  smtp([SMTP relay<br/>external])

  subgraph vpc[VPC, 2 AZs]
    subgraph public[Public subnets]
      waf{{WAF}} --- alb[ALB<br/>HTTPS 443, 80 redirects]
      nat[NAT gateway<br/>one per AZ]
    end
    subgraph private[Private subnets]
      web[web tasks<br/>Next.js BFF :3000]
      api[api tasks<br/>NestJS :4000]
      worker[worker task<br/>BullMQ]
      migrate[migrate task<br/>run-task, on release]
    end
    subgraph data[Data subnets, no route out]
      rds[(RDS PostgreSQL<br/>Multi-AZ)]
      valkey[(ElastiCache Valkey<br/>primary + replica)]
    end
    s3gw[S3 gateway endpoint]
  end

  s3[(S3: attachments,<br/>exports, logs)]
  aws[ECR, Secrets Manager,<br/>CloudWatch Logs, KMS]

  browser -- HTTPS --> waf
  alb -- HTTP :3000 --> web
  web -- "Service Connect<br/>http://api:4000" --> api
  api --> rds
  api --> valkey
  worker --> rds
  worker --> valkey
  migrate --> rds
  api -- objects --> s3gw
  worker -- objects --> s3gw
  s3gw --> s3
  browser -- presigned GET --> s3
  web -- token calls --> nat
  api -- JWKS --> nat
  worker -- reminders --> nat
  nat --> idp
  nat --> smtp
  nat --> aws
```

Only the ALB is reachable from the internet. Each arrow is also a security group rule: the ALB
reaches the web tasks on 3000 only, the web tasks reach the API on 4000 only, PostgreSQL admits
the api, worker and migrate groups, Valkey the api and worker groups, and every task's egress
is limited to the ports it needs (443 to AWS APIs and the OIDC provider, 5432, 6379, and for
the worker the SMTP port).

## What each module creates

| Module                                           | Creates                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [network](../infra/terraform/modules/network/)   | VPC over 2-4 named AZs; public, private and data subnets (`/20` each from a `/16`); internet gateway; a NAT gateway per AZ (or one); the default security group emptied; VPC flow logs (all traffic) to a KMS-encrypted log group; an S3 gateway endpoint limited to this account's buckets and ECR's layer bucket; optional interface endpoints                                                                                               |
| [database](../infra/terraform/modules/database/) | RDS for PostgreSQL 16 in the data subnets: KMS-encrypted storage and Performance Insights, `rds.force_ssl`, TLS 1.2 minimum, Multi-AZ, deletion protection, 14 days of backups, a final snapshot, enhanced monitoring, Database Insights (standard), log exports to encrypted log groups, IAM authentication, automatic minor upgrades, the master password managed by RDS in Secrets Manager; two empty secrets for the app's connection URLs |
| [cache](../infra/terraform/modules/cache/)       | ElastiCache for Valkey 8.1: a primary and a replica in two AZs with automatic failover, encryption at rest (KMS) and in transit (required), an AUTH token generated write-only, `maxmemory-policy noeviction` for BullMQ, snapshots, slow and engine logs; the `REDIS_URL` secret                                                                                                                                                              |
| [storage](../infra/terraform/modules/storage/)   | Attachments and exports buckets (SSE-KMS, versioned, private, TLS only, access-logged; exports expire after a day), a log bucket for ALB and S3 access logs, the app's S3 access policy, and the interim IAM user for static S3 keys                                                                                                                                                                                                           |
| [registry](../infra/terraform/modules/registry/) | ECR repositories `web` and `api` with immutable tags, KMS encryption, scan on push (or Inspector enhanced scanning) and a lifecycle policy                                                                                                                                                                                                                                                                                                     |
| [cluster](../infra/terraform/modules/cluster/)   | The ECS cluster (Fargate, Container Insights, ECS Exec logging configured but Exec disabled on services) and the Service Connect namespace                                                                                                                                                                                                                                                                                                     |
| [alb](../infra/terraform/modules/alb/)           | The public ALB: HTTPS listener (ACM certificate, TLS 1.3/1.2 policy, 404 for unknown hosts, no `Server` header), HTTP-to-HTTPS redirect, invalid headers dropped, deletion protection, access logs; a WAF web ACL (per-IP rate limit, five AWS managed rule groups) with logging that redacts cookies and authorization headers                                                                                                                |
| [service](../infra/terraform/modules/service/)   | One Fargate workload: task definition (read-only root filesystem, non-root, no capabilities, secrets from Secrets Manager), separate execution and task roles scoped to its resources, an encrypted log group, its security group, and optionally an ECS service, a target group with a host-name rule, and Service Connect                                                                                                                    |
| [kms](../infra/terraform/modules/kms/)           | One customer managed key with yearly rotation and an alias; optionally usable by CloudWatch Logs                                                                                                                                                                                                                                                                                                                                               |

Every module has a README with its inputs and outputs.

## How envs/example wires them

- **Keys:** six KMS keys, one per kind of data (`logs`, `database`, `cache`, `storage`,
  `registry`, `secrets`). Only the logs key lets CloudWatch Logs use it.
- **Web** (`module.web`): the Next.js BFF, two tasks of 0.5 vCPU and 1 GiB, behind the ALB for
  `https://<domain_name>`. Writable paths: `/tmp` and `.next/cache`. It reaches the API at
  `http://api:4000` through Service Connect and the OIDC provider over HTTPS.
- **API** (`module.api`): two tasks of 0.5 vCPU and 1 GiB, no load balancer, published as `api`
  in the Service Connect namespace; its security group admits the web tasks only. The proxy's
  per-request timeout is off and its idle timeout is 300 s, so live-update (SSE) streams with
  their 25 s heartbeat stay open. `TRUST_PROXY` is `loopback` plus the private subnets, so the
  per-IP rate limit keys on the browser address that the ALB appends to `X-Forwarded-For` and
  the BFF forwards.
- **Worker** (`module.worker`): one task of 0.25 vCPU and 0.5 GiB running `node dist/worker.js`
  from the API image; no inbound rule at all; 30 s to finish jobs after SIGTERM.
- **Migrate** (`module.migrate`): a task definition only (`node dist/db/cli/migrate.js` as
  `safetyboard_owner`), started with `aws ecs run-task` on each release. It does not run the
  demo seed.
- **Settings:** the same variables as `docker-compose.yml`, adapted: `S3_ENDPOINT` and
  `S3_PUBLIC_ENDPOINT` are the regional endpoint (`https://s3.<region>.amazonaws.com`),
  `S3_FORCE_PATH_STYLE=false`, `AUTH_ISSUER`/`OIDC_ISSUER` are `oidc_issuer`, `APP_ORIGIN` is
  `https://<domain_name>`. Secrets come from Secrets Manager only (next sections).
- **Tags:** `Project=safetyboard`, `Environment=<environment>`, `ManagedBy=terraform` on every
  resource through the provider's `default_tags`; ECS propagates service tags to tasks.

## Variables an operator sets

Required (no default):

| Variable          | Example                                            | Notes                                                 |
| ----------------- | -------------------------------------------------- | ----------------------------------------------------- |
| `domain_name`     | `safetyboard.example.com`                          | Point its DNS record at the `alb_dns_name` output     |
| `certificate_arn` | `arn:aws:acm:us-east-1:111122223333:certificate/…` | ACM certificate for `domain_name`, in the same region |
| `oidc_issuer`     | `https://id.example.com/realms/safetyboard`        | Exactly the tokens' `iss`, no trailing slash          |
| `web_image`       | a commit SHA tag, or `sha256:…`                    | Immutable tag or digest in the `web` repository       |
| `api_image`       | a commit SHA tag, or `sha256:…`                    | Also runs the worker and the migrate task             |

Commonly changed (defaults in brackets): `region` [`us-east-1`], `availability_zones`
[`us-east-1a`, `us-east-1b`], `environment` [`example`], `allowed_account_ids` [none; set it],
`single_nat_gateway` [false], `interface_endpoints` [none], `db_instance_class`
[`db.t4g.medium`], `db_multi_az` [true], `cache_node_type` [`cache.t4g.micro`],
`cpu_architecture` [`X86_64`], `web_desired_count`/`api_desired_count` [2],
`worker_desired_count` [1], `oidc_client_id` [`safetyboard-web`], `oidc_audience`
[`safetyboard-api`], `oidc_jwks_url` [the Keycloak path under the issuer; set it for other
providers], `mail_from`, `smtp_port` [465], `log_retention_days` [365],
`db_admin_security_group_ids` [none]. Every variable is described and validated in
[variables.tf](../infra/terraform/envs/example/variables.tf); placeholder values are in
[terraform.tfvars.example](../infra/terraform/envs/example/terraform.tfvars.example).

The OIDC client (`oidc_client_id`) is a confidential client with the redirect URI
`https://<domain_name>/api/auth/callback` and the post-logout redirect URI
`https://<domain_name>/`. Access tokens must carry the audience `oidc_audience` and the
`tenant_id` and `roles` claims, as the realm export in `docker/keycloak/` does locally.

## Secrets filled out of band

No secret value is a Terraform variable, and none is in the state:

| Secret (`safetyboard-<env>/…`) | Variable                                   | Who writes it                                                                                                                                   |
| ------------------------------ | ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| RDS-managed master secret      | (not used by the app)                      | RDS, which also rotates it                                                                                                                      |
| `redis-url`                    | `REDIS_URL`                                | Terraform, write-only: the AUTH token is an ephemeral value                                                                                     |
| `session-secret`               | `SESSION_SECRET`                           | Terraform, write-only: generated ephemeral value; bump `session_secret_version` to rotate                                                       |
| `database-url/app`             | `DATABASE_URL`                             | Operator, after the bootstrap SQL                                                                                                               |
| `database-url/owner`           | `DATABASE_OWNER_URL`                       | Operator, after the bootstrap SQL (migrate task only)                                                                                           |
| `oidc-client-secret`           | `OIDC_CLIENT_SECRET`                       | Operator, from the OIDC provider                                                                                                                |
| `smtp-url`                     | `SMTP_URL`                                 | Operator: `smtps://<user>:<password>@<relay>:465` (worker only)                                                                                 |
| `s3-credentials`               | `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | Operator: JSON `{"access_key_id": "…", "secret_access_key": "…"}` of an access key created for the interim user (`interim_storage_user` output) |

The `secrets_to_fill` output lists the ARNs. Write each value from a file rather than the
command line, so it stays out of shell history:

```sh
aws secretsmanager put-secret-value --secret-id <arn> --secret-string file://value.txt
```

**Bootstrap SQL.** RDS creates no application database: as locally
(`docker/postgres/init/01-roles-and-databases.sh`), `safetyboard_owner` must own the database
and its `public` schema, and `safetyboard_app` must own nothing. The database has no public
address, so run this once from a temporary administration host inside the VPC whose security
group you pass in `db_admin_security_group_ids` (remove it afterwards). Connect as the master
user (password in the RDS-managed secret) with TLS (`sslmode=verify-full` and the
[RDS CA bundle](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/UsingWithRDS.SSL.html)):

```sql
-- On the postgres database. psql's \password sends a SCRAM hash, never the clear text.
CREATE ROLE safetyboard_owner LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOREPLICATION;
CREATE ROLE safetyboard_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOREPLICATION NOINHERIT;
\password safetyboard_owner
\password safetyboard_app

-- RDS's master user is not a superuser: it must be a member of the owner to hand it objects.
GRANT safetyboard_owner TO safetyboard_admin;
CREATE DATABASE safetyboard OWNER safetyboard_owner;
REVOKE ALL ON DATABASE safetyboard FROM PUBLIC;
GRANT CONNECT ON DATABASE safetyboard TO safetyboard_app;

\connect safetyboard
ALTER SCHEMA public OWNER TO safetyboard_owner;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO safetyboard_app;

\connect postgres
REVOKE safetyboard_owner FROM safetyboard_admin;
```

Then store the two URLs, for example
`postgres://safetyboard_app:<password>@<database_address>:5432/safetyboard?sslmode=no-verify`.
`rds.force_ssl` makes every connection encrypted; `no-verify` skips the server certificate
check because the images do not contain the RDS CA bundle yet (see
[Accepted risks](#accepted-risks) and [Follow-ups](#follow-ups)). Rotating a role password is
the same `\password` followed by `put-secret-value` and a new deployment of the services.

## First deployment, in order

This is what an operator would do; this repository does none of it.

1. Issue the ACM certificate for `domain_name` (DNS validation) and set up the OIDC client.
2. `terraform apply -target=module.registry`, then push both images (by commit SHA).
3. `terraform apply`. The services start but their tasks fail until the secrets exist.
4. Run the bootstrap SQL, fill the secrets above, create the interim user's access key.
5. Run the migrations with the `migrate_task` output:
   `aws ecs run-task --cluster <cluster> --task-definition <arn> --launch-type FARGATE --network-configuration 'awsvpcConfiguration={subnets=[<private subnets>],securityGroups=[<migrate sg>],assignPublicIp=DISABLED}'`.
6. `aws ecs update-service --force-new-deployment` for `web`, `api` and `worker`.
7. Point `domain_name` at the `alb_dns_name` output (Route 53 alias or CNAME).

A release pushes new tags (step 2), then sets `web_image` and `api_image` and applies in two
steps, so the schema changes before the new API version starts: `terraform apply
-target=module.migrate`, the run-task of step 5, then a full `terraform apply` (ECS rolls the
services, with automatic rollback if the new tasks fail).

## Estimated monthly cost

**Region us-east-1, on-demand prices, USD, 730 hours a month, two AZs, the defaults of
`envs/example`.** Unit prices are from the public AWS Price List bulk API (us-east-1 offer
files, retrieved 2026-11-29; offer versions at the end of this section). Usage volumes are
assumptions, stated per line; they are not measurements, and taxes are excluded.

| Component           | Configuration and assumption                                                            | Unit price                                                             | Monthly    |
| ------------------- | --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- | ---------- |
| NAT gateways        | 2 gateways × 730 h                                                                      | 0.045 per hour                                                         | 65.70      |
| NAT data processing | 20 GB (OIDC, SMTP, AWS APIs; S3 and ECR layers bypass NAT)                              | 0.045 per GB                                                           | 0.90       |
| Public IPv4, NAT    | 2 addresses × 730 h                                                                     | 0.005 per hour                                                         | 7.30       |
| ALB                 | 1 × 730 h                                                                               | 0.0225 per hour                                                        | 16.43      |
| ALB capacity        | 1 LCU on average × 730 h                                                                | 0.008 per LCU-hour                                                     | 5.84       |
| Public IPv4, ALB    | 2 addresses (one per AZ, the minimum) × 730 h                                           | 0.005 per hour                                                         | 7.30       |
| WAF                 | 1 web ACL, 6 rules (rate limit + 5 managed groups), 1 M requests                        | 5.00 per ACL, 1.00 per rule, 0.60 per million                          | 11.60      |
| RDS PostgreSQL      | db.t4g.medium Multi-AZ × 730 h                                                          | 0.129 per hour                                                         | 94.17      |
| RDS storage         | 20 GB gp3, Multi-AZ                                                                     | 0.23 per GB-month                                                      | 4.60       |
| ElastiCache Valkey  | 2 × cache.t4g.micro × 730 h                                                             | 0.0128 per node-hour                                                   | 18.69      |
| Fargate, web        | 2 tasks × (0.5 vCPU + 1 GB) × 730 h, x86_64                                             | 0.04048 per vCPU-hour, 0.004445 per GB-hour                            | 36.04      |
| Fargate, api        | 2 tasks × (0.5 vCPU + 1 GB) × 730 h, x86_64                                             | same                                                                   | 36.04      |
| Fargate, worker     | 1 task × (0.25 vCPU + 0.5 GB) × 730 h, x86_64                                           | same                                                                   | 9.01       |
| ECR storage         | 5 GB of images                                                                          | 0.10 per GB-month                                                      | 0.50       |
| CloudWatch Logs     | 10 GB ingested (containers, flow logs, RDS, ElastiCache, WAF), 10 GB stored             | 0.50 per GB ingested (vended logs: same first tier), 0.03 per GB-month | 5.30       |
| KMS                 | 6 customer managed keys (requests assumed within the free tier)                         | 1.00 per key-month                                                     | 6.00       |
| Secrets Manager     | 8 secrets (API calls negligible: read at task start)                                    | 0.40 per secret-month                                                  | 3.20       |
| S3                  | 15 GB Standard (attachments, logs), requests negligible                                 | 0.023 per GB-month                                                     | 0.35       |
| Data transfer       | 50 GB out to the internet (within the 100 GB monthly free allowance), 20 GB between AZs | 0.09 per GB out after 100 GB; 0.01 per GB each way between AZs         | 0.40       |
| **Total**           |                                                                                         |                                                                        | **329.36** |

**What dominates:** RDS Multi-AZ (99, 30%), Fargate (81, 25%), the NAT gateways with their
addresses (74, 22%), the ALB with its addresses (30) and the WAF (12). Together they are over
90% of the total.

**Cheaper options** (each trades availability or headroom for money; prices as above):

| Change                                            | Monthly saving        | Trade-off                                             |
| ------------------------------------------------- | --------------------- | ----------------------------------------------------- |
| `single_nat_gateway = true`                       | 36.50                 | Losing that AZ cuts outbound traffic for every task   |
| `db_multi_az = false` (db.t4g.medium)             | 49.02                 | No standby: an AZ or instance failure means a restore |
| `db_instance_class = "db.t4g.small"` (Multi-AZ)   | 46.72                 | 2 GiB of memory; CPU credits run out sooner           |
| `cpu_architecture = "ARM64"`                      | 16.21                 | Needs arm64 builds of both images                     |
| All of: single NAT, ARM64, single-AZ db.t4g.small | 125.82 (total 203.54) | A non-production profile                              |

Costs that grow instead: each interface endpoint (`interface_endpoints`) adds 14.60 a month
for two AZs (0.01 per endpoint-AZ-hour) plus 0.01 per GB, so the four that would replace most
NAT traffic (`ecr.api`, `ecr.dkr`, `logs`, `secretsmanager`) cost 58.40 a month, more than the
NAT data they save at this traffic. `ecr_enhanced_scanning` costs 0.09 per image pushed and
0.01 per automated rescan. RDS CPU credits beyond the burstable baseline cost 0.075 per
vCPU-hour; Database Insights beyond 7 days of retention costs extra.

**Not verified or not included:**

- **AWS WAF pricing changes on 2027-02-01** (AWS WAF pricing page,
  https://aws.amazon.com/waf/pricing/, fetched 2026-11-29; not yet in the Price List API): the
  web ACL and rule fees are replaced by 0.01 per hour per protected resource (7.30 a month) and
  0.60 per million requests, which would bring the WAF line to about 7.90 at the same traffic.
- **Performance Insights / Database Insights standard:** no SKU in the Price List API; "7 days
  included at no additional cost" is from https://aws.amazon.com/rds/performance-insights/pricing/
  (fetched 2026-11-29).
- **Container Insights (standard) and ECS Service Connect:** no SKU found in the Price List API;
  Container Insights metrics and the Service Connect proxy's resources are not priced separately
  above (the proxy uses part of each task's CPU and memory).
- **Backup storage:** RDS (0.095 per GB-month) and ElastiCache (0.085 per GB-month) backups are
  assumed to stay within their free allocations, whose size the SKUs do not state.
- **Traffic between AZs:** the offer also lists cross-AZ usage types at 0.00 per GB effective
  2026-11-01 without saying which traffic they apply to; the estimate assumes 0.01 per GB each
  way.
- Not included at all: Route 53, the ACM certificate, Savings Plans or reserved instances,
  support plans and taxes.

Offer files (AWS Price List bulk API, us-east-1): AmazonEC2 20261124231417, AmazonVPC
20261125055256, AWSELB 20261125185832, AmazonRDS 20261127003842, AmazonElastiCache
20261125150226, AmazonECS 20261125150250, AmazonECR 20261127152812, AmazonInspectorV2
20261125150140, awswaf 20261123191830, AmazonCloudWatch 20261125150240, awskms
20261125150214, AWSSecretsManager 20261125150145, AmazonS3 20261127223327, AWSDataTransfer 20261119105841.

## Accepted risks

### Checkov skips

Each skip is an inline `#checkov:skip=<id>:<reason>` on the resource; CI fails on any other
finding.

| Check       | Resource                                                       | Why it is accepted                                                                                                                                                                                                                  |
| ----------- | -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CKV_AWS_260 | `module.alb.aws_vpc_security_group_ingress_rule.http`          | Port 80 is open to the internet only so the HTTP listener can answer with a 301 to HTTPS; that listener has no forward action.                                                                                                      |
| CKV_AWS_378 | `aws_lb_target_group.this` (service module)                    | The ALB talks HTTP to the web tasks: TLS ends at the ALB, the hop stays in the private subnets between two security groups, and the container serves plain HTTP. Re-encrypting would need a certificate in every task.              |
| CKV_AWS_31  | `module.cache.aws_elasticache_replication_group.this`          | False positive: the AUTH token is set through the write-only `auth_token_wo` argument (kept out of state), which the check does not read. Transit encryption is required.                                                           |
| CKV2_AWS_57 | `module.database.aws_secretsmanager_secret.connection_url` (2) | Connection URLs of roles whose passwords are set with SQL; RDS rotation functions expect RDS's JSON secret format. Rotated with the runbook above (`\password`, `put-secret-value`, redeploy). The master secret is rotated by RDS. |
| CKV2_AWS_57 | `module.cache.aws_secretsmanager_secret.url`                   | The AUTH token is rotated by increasing `auth_token_version`; a rotation function cannot change ElastiCache's token and the secret together. The `ROTATE` strategy keeps the old token valid during the switch.                     |
| CKV2_AWS_57 | `aws_secretsmanager_secret.out_of_band` (3)                    | The OIDC client secret, SMTP credentials and the interim S3 key are issued by other systems and rotated there, then stored again.                                                                                                   |
| CKV2_AWS_57 | `aws_secretsmanager_secret.session`                            | Rotating `SESSION_SECRET` signs every user out, so it is a deliberate operation (`session_secret_version`), not a schedule.                                                                                                         |
| CKV_AWS_273 | `module.storage.aws_iam_user.interim_access`                   | The API requires static S3 keys today. The user has no console access and only the bucket policy (through a group); its key is created out of band and never in state. Removed by the first follow-up.                              |
| CKV_AWS_145 | `module.storage.aws_s3_bucket.logs`                            | ALB access logs and S3 server access logs can be delivered only to SSE-S3 buckets, not SSE-KMS. The log bucket is private, TLS-only and versioned.                                                                                  |
| CKV_AWS_18  | `module.storage.aws_s3_bucket.logs`                            | It is the access-log destination; logging it into itself would log every log delivery.                                                                                                                                              |
| CKV_AWS_144 | `module.storage.aws_s3_bucket.logs`, `aws_s3_bucket.app` (2)   | Single-region design. Cross-region replication doubles storage and needs a second region's key; versioning and RDS backups cover accidental deletion. A disaster-recovery requirement would change this.                            |
| CKV2_AWS_62 | `module.storage.aws_s3_bucket.logs`, `aws_s3_bucket.app` (2)   | Nothing consumes S3 events: the API records uploads itself.                                                                                                                                                                         |

Checkov reports 22 skipped results for these 14 annotations, because `aws_s3_bucket.app` and
the secrets use `for_each` and the target group is evaluated once per service module call.

### Design choices that are not Checkov findings

- **Web-to-API traffic is plain HTTP inside the VPC.** Service Connect can encrypt it with
  certificates from AWS Private CA; that is not configured because of the CA's cost. The hop
  stays in the private subnets, and the API's security group admits only the web tasks.
- **PostgreSQL connections are encrypted but the app does not verify the server certificate**
  (`sslmode=no-verify`) until the images carry the RDS CA bundle. An attacker would need to
  intercept traffic inside the VPC.
- **Static S3 keys** for the API and the worker (interim user above) instead of the task role.
- **Outbound HTTPS to any address** (`0.0.0.0/0:443`) from the tasks: the OIDC provider is
  external and AWS APIs are reached through NAT. Interface endpoints and an egress proxy or
  AWS Network Firewall would narrow it, at a cost.
- **ALB logs bucket uses the legacy ELB account principal as well as the log-delivery service
  principal**, which is what us-east-1 needs; in regions opened after August 2022 the
  `aws_elb_service_account` lookup and its statement are not needed.
- **WAF body inspection:** ALB requests are inspected on their first 8 KB, and the Common rule
  set's `SizeRestrictions_BODY` only counts (attachment uploads are larger). The API enforces
  its own size limits and content sniffing.

## Follow-ups

1. **S3 through the task role.** Let the API fall back to the AWS SDK's default credential
   chain when `S3_ACCESS_KEY_ID`/`S3_SECRET_ACCESS_KEY` are unset (an app change), then set
   `create_interim_access_user = false`, drop the `s3-credentials` secret and delete the key.
   The api and worker task roles already carry the access policy.
2. **Verify the database certificate.** Add Amazon's RDS CA bundle to the API image and use
   `sslmode=verify-full&sslrootcert=<path>` in both URLs.
3. **IAM database authentication** for `safetyboard_app` and `safetyboard_owner` (already
   enabled on the instance) would remove the two database passwords.
4. **Service Connect TLS** with an AWS Private CA if in-VPC encryption is required.
5. **Operations not covered here:** CloudWatch alarms and notifications, service auto scaling,
   the DNS record and the certificate, a remote state backend (commented in `versions.tf`).
6. **Check the writable volumes on a first deployment:** Fargate task volumes replace the
   compose tmpfs mounts; confirm that the `node` user can write to `/tmp` and
   `/app/apps/web/.next/cache`.

## Validation results

Run on 2026-11-29 from the pinned images (Docker), with the same versions as
[terraform.yml](../.github/workflows/terraform.yml):

| Tool                                  | Command                                                                                 | Result                                                     |
| ------------------------------------- | --------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| Terraform 1.17.2                      | `terraform fmt -check -recursive`                                                       | No changes                                                 |
| Terraform 1.17.2, AWS provider 6.74.0 | `terraform init -backend=false && terraform validate` in `envs/example` and each module | `Success! The configuration is valid.` (10 of 10)          |
| TFLint 0.66.0, AWS ruleset 0.50.0     | `tflint --recursive --config "$PWD/.tflint.hcl"` (preset `all`)                         | No issues                                                  |
| Checkov 3.4.11                        | `checkov --directory . --framework terraform`                                           | `Passed checks: 561, Failed checks: 0, Skipped checks: 22` |
