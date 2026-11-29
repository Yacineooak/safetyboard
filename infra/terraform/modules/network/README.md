# network

A VPC across 2-4 named availability zones with three subnet tiers, one subnet per AZ in each.
The zones are an explicit input (checked at plan time against the region's available zones), so
the subnet layout never shifts when AWS adds a zone.

| Tier    | Holds                                     | Route out of the VPC       |
| ------- | ----------------------------------------- | -------------------------- |
| public  | the internet-facing ALB, the NAT gateways | internet gateway           |
| private | the ECS tasks (web, api, worker, migrate) | NAT gateway of the same AZ |
| data    | RDS PostgreSQL, ElastiCache               | none (local route only)    |

Also:

- **Default security group** adopted with no rules, so anything launched without an explicit
  group has no network access.
- **No automatic public IPs** in the public tier (`map_public_ip_on_launch = false`).
- **VPC flow logs** (all traffic) to a CloudWatch log group encrypted with the given KMS key,
  delivered by a role that may only write to that group.
- **S3 gateway endpoint** on the private route tables. It is free and keeps S3 traffic (the
  app's buckets, and ECR image layers, which ECR serves from S3) off the NAT gateways. Its
  policy allows only buckets owned by this account plus the regional ECR layer bucket.
- **Optional interface endpoints** (`interface_endpoints`, for example
  `["ecr.api", "ecr.dkr", "logs", "secretsmanager"]`). Off by default: each costs an hourly fee
  per AZ, more than the NAT data-processing charge it saves at this app's traffic. Turn them on
  when the NAT data charge grows or when tasks must not leave the VPC for AWS APIs.

`single_nat_gateway = true` keeps one NAT gateway for every AZ: it saves one gateway's hourly
charge and public IPv4 address per extra AZ, but an outage of that AZ cuts every task's outbound
traffic (OIDC token calls, SMTP, AWS APIs without endpoints).

| Input                     | Default        | Notes                               |
| ------------------------- | -------------- | ----------------------------------- |
| `name`                    | —              | Name prefix                         |
| `cidr_block`              | `10.40.0.0/16` | /16 to /20, split in /20s for a /16 |
| `availability_zones`      | —              | 2-4 zone names, e.g. `us-east-1a`   |
| `single_nat_gateway`      | `false`        | One NAT per AZ by default           |
| `interface_endpoints`     | `[]`           | Service suffixes, e.g. `ecr.api`    |
| `logs_kms_key_arn`        | —              | Must allow CloudWatch Logs          |
| `flow_log_retention_days` | `365`          | A CloudWatch Logs retention value   |

Outputs: `vpc_id`, `vpc_cidr_block`, `availability_zones`, `public_subnet_ids`,
`private_subnet_ids`, `private_subnet_cidr_blocks`, `data_subnet_ids`, `s3_prefix_list_id`,
`nat_public_ips`.
