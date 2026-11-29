data "aws_caller_identity" "current" {}

data "aws_partition" "current" {}

data "aws_region" "current" {}

locals {
  account_root = "arn:${data.aws_partition.current.partition}:iam::${data.aws_caller_identity.current.account_id}:root"

  # The account administers the key and delegates use to IAM policies (the default key policy).
  # Every service that uses the key (RDS, ElastiCache, S3, ECR, Secrets Manager) acts for an IAM
  # principal whose own policy must allow it.
  account_statement = {
    Sid       = "AccountAdministersAndDelegatesToIam"
    Effect    = "Allow"
    Principal = { AWS = local.account_root }
    Action    = "kms:*"
    Resource  = "*"
  }

  # CloudWatch Logs encrypts log groups as its own service principal, so the key policy must
  # name it. The condition limits it to log groups of this account and region.
  logs_statement = {
    Sid       = "CloudWatchLogsEncryptsThisAccountsLogGroups"
    Effect    = "Allow"
    Principal = { Service = "logs.${data.aws_region.current.region}.amazonaws.com" }
    Action = [
      "kms:Encrypt",
      "kms:Decrypt",
      "kms:ReEncrypt*",
      "kms:GenerateDataKey*",
      "kms:Describe*",
    ]
    Resource = "*"
    Condition = {
      ArnLike = {
        "kms:EncryptionContext:aws:logs:arn" = "arn:${data.aws_partition.current.partition}:logs:${data.aws_region.current.region}:${data.aws_caller_identity.current.account_id}:log-group:*"
      }
    }
  }
}

resource "aws_kms_key" "this" {
  description             = var.description
  enable_key_rotation     = true
  rotation_period_in_days = var.rotation_period_in_days
  deletion_window_in_days = var.deletion_window_in_days

  # In a key policy, "Resource": "*" means "this key"; the policy is written inline rather than
  # through aws_iam_policy_document, which scanners read as an identity policy.
  policy = jsonencode({
    Version   = "2012-10-17"
    Statement = concat([local.account_statement], var.allow_cloudwatch_logs ? [local.logs_statement] : [])
  })
}

resource "aws_kms_alias" "this" {
  name          = "alias/${var.alias}"
  target_key_id = aws_kms_key.this.key_id
}
