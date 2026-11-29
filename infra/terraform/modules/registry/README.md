# registry

ECR repositories for the images built from `docker/web.Dockerfile` and `docker/api.Dockerfile`
(the api image also runs the worker and the migrate task).

- **Immutable tags:** a pushed tag can never point to another image, so a task definition that
  names a tag always starts the same image. Deploy by digest or by a unique tag (a commit SHA).
- **KMS encryption** with the given customer managed key.
- **Scanning:** basic scan on push. `enhanced_scanning = true` switches the registry to Amazon
  Inspector with continuous rescans of the `<name>/*` repositories; it is a registry-wide
  setting (one per account and region) and is charged per image scanned.
- **Lifecycle:** untagged images expire after 7 days; beyond `images_to_keep` images, the
  oldest expire.

The repositories are not deleted while they hold images (`force_delete = false`).

| Input               | Default          | Notes                            |
| ------------------- | ---------------- | -------------------------------- |
| `name`              | —                | Repository namespace             |
| `repositories`      | `["web", "api"]` |                                  |
| `kms_key_arn`       | —                |                                  |
| `images_to_keep`    | `30`             |                                  |
| `enhanced_scanning` | `false`          | Registry-wide, Inspector pricing |

Outputs: `repository_urls`, `repository_arns` (both keyed by repository).
