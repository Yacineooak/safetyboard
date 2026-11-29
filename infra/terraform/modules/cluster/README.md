# cluster

The ECS cluster every service runs in, created once per environment:

- Fargate and Fargate Spot capacity providers, Fargate by default.
- Container Insights enabled (CPU, memory, network and task counts per service).
- ECS Exec logging configured with KMS encryption and an encrypted log group. Exec itself stays
  disabled on every service (`enable_execute_command = false` in the service module).
- A Cloud Map HTTP namespace for ECS Service Connect, set as the cluster default. The web
  service resolves the API through it; see the [service module](../service/README.md).

| Input                | Default | Notes                      |
| -------------------- | ------- | -------------------------- |
| `name`               | —       | Cluster and namespace name |
| `logs_kms_key_arn`   | —       | Must allow CloudWatch Logs |
| `log_retention_days` | `365`   | ECS Exec session logs      |

Outputs: `cluster_arn`, `cluster_name`, `service_connect_namespace_arn`.
