# service

One ECS Fargate workload, used four times by `envs/example`: `web` (behind the public ALB),
`api` (Service Connect only), `worker` (no inbound traffic) and `migrate` (a task definition
without a service, for `aws ecs run-task`).

**Task definition**

- One container, `readonlyRootFilesystem`, not privileged, every Linux capability dropped, an
  init process as PID 1, and the image's unprivileged `node` user pinned (`user`; `root` is
  rejected).
- Fargate has no tmpfs, so `writable_paths` (default `/tmp`) become ephemeral task volumes.
- Plain settings in `environment`; secrets only through `secrets` (Secrets Manager ARNs,
  optionally with a JSON key), injected by ECS at start. Nothing secret is in the task
  definition.
- The container health check is explicit (`health_check_command`): ECS ignores the
  Dockerfile's `HEALTHCHECK`.
- Logs go to `/<cluster>/<name>` (KMS-encrypted, with a retention) through `awslogs` in
  non-blocking mode.

**IAM**

- Execution role (the ECS agent): pull from the one repository given, write to the service's
  log group, read the listed secrets, decrypt them with the secrets key through Secrets Manager
  only. `ecr:GetAuthorizationToken` is the only action on `*` (it has no resource scope).
- Task role (the app's own AWS calls): only the managed policies in `task_role_policy_arns`.
- Both trust `ecs-tasks.amazonaws.com` for this account and region only (`aws:SourceAccount`,
  `aws:SourceArn`).

**Network**

- Private subnets, no public IP.
- Own security group: ingress from the load balancer and from `allowed_client_security_group_ids`
  only, on the container port; egress only to `egress_rules` (port plus CIDR, security group or
  prefix list). There is no allow-all egress.

**Optional attachments**

- `load_balancer`: an IP target group (health check on `health_check_path`) and a listener
  rule that forwards only the given host names.
- `service_connect`: joins the cluster's Service Connect namespace. With `server_alias`, the
  service is published as `http://<alias>:<container_port>` to clients in the namespace;
  without it, the service is a client only. The proxy's per-request timeout is disabled and its
  idle timeout is 300 s, because the API's server-sent-event streams stay open for minutes.

**Deployments:** rolling (100% minimum, 200% maximum) with the deployment circuit breaker and
automatic rollback. ECS Exec is disabled.

**Why Service Connect for the API, not an internal load balancer.** Only the web BFF calls the
API. Service Connect gives it a stable name (`http://api:4000`), health-aware load balancing
and retries in the Envoy proxy ECS manages, and per-service traffic metrics, with no extra
load balancer to pay for (an ALB-hour costs USD 0.0225 plus LCUs in us-east-1). The API's
security group admits the web tasks' security group only, so neither the worker nor anything
else in the VPC can call it. The trade-offs: the proxy shares the task's CPU and memory, and
the web-to-API hop is plain HTTP inside the private subnets unless Service Connect TLS is
enabled with an AWS Private CA (not configured here; see the accepted risks in
[docs/infrastructure.md](../../../../docs/infrastructure.md#accepted-risks)). An internal ALB
would also be plain HTTP to the targets.

| Input                               | Default    | Notes                                         |
| ----------------------------------- | ---------- | --------------------------------------------- |
| `name`                              | —          | Service and container name                    |
| `cluster_name`, `cluster_arn`       | —          |                                               |
| `create_service`                    | `true`     | `false`: task definition only (migrations)    |
| `vpc_id`, `subnet_ids`              | —          | Private subnets                               |
| `image`                             | —          | `repo:tag` or `repo@sha256:…`                 |
| `repository_arn`                    | —          | Pull permission scope                         |
| `command`                           | `null`     | Overrides the image's CMD                     |
| `user`                              | `node`     | Never root                                    |
| `cpu`, `memory`                     | 512, 1024  | Fargate sizes                                 |
| `cpu_architecture`                  | `X86_64`   | or `ARM64`                                    |
| `desired_count`                     | `2`        |                                               |
| `container_port`                    | `null`     | `null` for no inbound traffic                 |
| `environment`                       | `{}`       | Never secrets                                 |
| `secrets`                           | `{}`       | Name → Secrets Manager ARN                    |
| `secrets_kms_key_arn`               | `null`     | Required with `secrets`                       |
| `task_role_policy_arns`             | `{}`       | The app's AWS permissions                     |
| `health_check_command`              | `null`     | CMD form                                      |
| `stop_timeout_seconds`              | `30`       | 2-120                                         |
| `writable_paths`                    | `["/tmp"]` | Ephemeral volumes                             |
| `load_balancer`                     | `null`     | Listener, ALB security group, hosts, priority |
| `service_connect`                   | `null`     | Namespace, optional server alias              |
| `allowed_client_security_group_ids` | `{}`       | Direct clients (Service Connect)              |
| `egress_rules`                      | `{}`       | The only allowed destinations                 |
| `logs_kms_key_arn`                  | —          |                                               |
| `log_retention_days`                | `365`      |                                               |

Outputs: `security_group_id`, `task_definition_arn`, `task_role_arn`, `execution_role_arn`,
`log_group_name`, `service_name`.
