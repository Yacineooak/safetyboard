# cache

ElastiCache for Valkey (the Redis protocol the app's ioredis and BullMQ clients speak) for the
API's rate-limit counters, the BullMQ job queues and the live-event pub/sub.

- **Topology:** one replication group, cluster mode off (BullMQ's multi-key commands need a
  queue's keys on one shard), a primary and at least one replica in another AZ, with automatic
  failover. A single node is not offered: losing it would lose queued jobs and stop the API,
  whose rate limits fail closed when Redis is unreachable.
- **Network:** isolated data subnets; the security group accepts 6379 only from the groups in
  `allowed_security_group_ids`.
- **Encryption:** at rest with the given KMS key; in transit required (`rediss://` only).
- **Authentication:** an AUTH token generated during the apply as an ephemeral value and passed
  through write-only arguments (`auth_token_wo`, `secret_string_wo`), so it is in neither the
  plan nor the state. The secret `<name>/redis-url` holds the full `REDIS_URL`
  (`rediss://:<token>@<primary endpoint>:6379/0`). Increase `auth_token_version` to rotate: the
  update strategy `ROTATE` keeps the old token valid until the api and worker are redeployed.
- **Eviction:** `maxmemory-policy noeviction`, which BullMQ requires (an evicted key is a lost
  job). Watch `DatabaseMemoryUsagePercentage`.
- **Operations:** 7 days of snapshots, a final snapshot on delete, slow and engine logs to
  encrypted log groups, automatic minor version upgrades.

The Node clients verify the server certificate with Node's default CA store; ElastiCache's
certificates chain to Amazon's public root CAs, so no extra CA bundle is needed.

| Input                        | Default           | Notes                                |
| ---------------------------- | ----------------- | ------------------------------------ |
| `name`                       | —                 | Replication group ID and name prefix |
| `vpc_id`, `subnet_ids`       | —                 | Data subnets, 2+ AZs                 |
| `allowed_security_group_ids` | `{}`              | Static labels → security group IDs   |
| `engine_version`             | `8.1`             | Valkey                               |
| `node_type`                  | `cache.t4g.micro` |                                      |
| `node_count`                 | `2`               | 2-6; failover is always on           |
| `snapshot_retention_days`    | `7`               |                                      |
| `auth_token_version`         | `1`               | Increase to rotate the AUTH token    |
| `kms_key_arn`                | —                 | Data at rest                         |
| `secrets_kms_key_arn`        | —                 | The REDIS_URL secret                 |
| `logs_kms_key_arn`           | —                 | Log groups                           |
| `log_retention_days`         | `365`             |                                      |

Outputs: `primary_endpoint_address`, `port`, `security_group_id`, `url_secret_arn`.
