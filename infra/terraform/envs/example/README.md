# envs/example

An example environment that wires every module into one SafetyBoard deployment on AWS. It is
**validated in CI only** (`terraform init -backend=false`, `terraform validate`, TFLint,
Checkov): this repository has no AWS credentials and never runs `plan` or `apply`.

The full description (architecture diagram, variables, secrets filled out of band, cost
estimate, accepted risks, validation results) is in
[docs/infrastructure.md](../../../../docs/infrastructure.md).

| File                       | Contents                                                                |
| -------------------------- | ----------------------------------------------------------------------- |
| `versions.tf`              | Terraform and provider versions; a commented S3 backend                 |
| `main.tf`                  | Provider (default tags), KMS keys, and every module call                |
| `secrets.tf`               | App secrets: created empty (filled out of band) or generated write-only |
| `variables.tf`             | Inputs, each described and validated                                    |
| `outputs.tf`               | DNS target, repositories, secrets to fill, the migrate task             |
| `terraform.tfvars.example` | Placeholder values (account `111122223333`, `.example` names)           |
| `.terraform.lock.hcl`      | Provider versions and checksums CI validates against                    |

Variables without a default (an operator must set them): `domain_name`, `certificate_arn`,
`oidc_issuer`, `web_image`, `api_image`.

Validate locally (no AWS account needed):

```sh
cd infra/terraform/envs/example
terraform init -backend=false
terraform validate
```
