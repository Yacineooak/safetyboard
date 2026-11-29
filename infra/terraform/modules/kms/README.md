# kms

One customer managed KMS key with automatic rotation and an alias. The key policy is the
default one (the account administers the key and delegates its use to IAM policies), plus,
when `allow_cloudwatch_logs = true`, a statement that lets CloudWatch Logs encrypt this
account's log groups in this region.

`envs/example` creates one key per kind of data (logs, database, cache, object storage,
registry, secrets), so a key policy or grant mistake exposes one kind of data only. Each key
costs about USD 1 a month (see [docs/infrastructure.md](../../../../docs/infrastructure.md)).

| Input                     | Default | Notes                                  |
| ------------------------- | ------- | -------------------------------------- |
| `alias`                   | —       | Without the `alias/` prefix            |
| `description`             | —       |                                        |
| `allow_cloudwatch_logs`   | `false` | Adds the CloudWatch Logs key statement |
| `rotation_period_in_days` | `365`   | 90-2560                                |
| `deletion_window_in_days` | `30`    | 7-30                                   |

Outputs: `key_arn`, `key_id`, `alias_name`.
