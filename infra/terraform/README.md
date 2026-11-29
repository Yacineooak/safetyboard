# infra/terraform

Terraform for running SafetyBoard on AWS (ECS Fargate, RDS PostgreSQL, ElastiCache for Valkey,
S3, ECR, ALB with WAF). **Nothing is deployed by this repository**: CI checks formatting,
validates the configuration and runs TFLint and Checkov, with no AWS credentials.

- [docs/infrastructure.md](../../docs/infrastructure.md): architecture, variables, secrets,
  cost estimate, accepted risks and validation results.
- [envs/example](envs/example/README.md): the environment that wires the modules together.
- Modules: [network](modules/network/README.md), [database](modules/database/README.md),
  [cache](modules/cache/README.md), [storage](modules/storage/README.md),
  [registry](modules/registry/README.md), [cluster](modules/cluster/README.md),
  [alb](modules/alb/README.md), [service](modules/service/README.md),
  [kms](modules/kms/README.md).
- `.tflint.hcl`: TFLint configuration (all Terraform rules, the AWS ruleset).
