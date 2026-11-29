data "aws_caller_identity" "current" {}

data "aws_partition" "current" {}

data "aws_region" "current" {}

# Legacy regions deliver ALB access logs from a regional ELB account rather than the
# logdelivery service principal; the bucket policy allows both.
data "aws_elb_service_account" "current" {}

locals {
  account_id = data.aws_caller_identity.current.account_id
  partition  = data.aws_partition.current.partition

  # Bucket names are global: the account ID keeps them unique without random suffixes.
  app_buckets = {
    attachments = "${var.name}-attachments-${local.account_id}"
    exports     = "${var.name}-exports-${local.account_id}"
  }
}

# -----------------------------------------------------------------------------------------------
# Log bucket: ALB access logs and S3 server access logs of the app buckets.
# -----------------------------------------------------------------------------------------------

resource "aws_s3_bucket" "logs" {
  #checkov:skip=CKV_AWS_145:ALB access logs and S3 server access logs can only be delivered to a bucket encrypted with SSE-S3, not SSE-KMS.
  #checkov:skip=CKV_AWS_18:This is the access-log sink; logging it to itself would log every log delivery recursively.
  #checkov:skip=CKV_AWS_144:Logs stay in the deployment region; cross-region replication is a disaster-recovery choice left to the operator.
  #checkov:skip=CKV2_AWS_62:Nothing consumes events from the log bucket.
  bucket = "${var.name}-logs-${local.account_id}"
}

resource "aws_s3_bucket_ownership_controls" "logs" {
  bucket = aws_s3_bucket.logs.id

  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

resource "aws_s3_bucket_public_access_block" "logs" {
  bucket = aws_s3_bucket.logs.id

  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_server_side_encryption_configuration" "logs" {
  bucket = aws_s3_bucket.logs.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_versioning" "logs" {
  bucket = aws_s3_bucket.logs.id

  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "logs" {
  bucket = aws_s3_bucket.logs.id

  rule {
    id     = "expire-logs"
    status = "Enabled"

    filter {}

    expiration {
      days = var.log_retention_days
    }

    noncurrent_version_expiration {
      noncurrent_days = 30
    }

    abort_incomplete_multipart_upload {
      days_after_initiation = 1
    }
  }

  depends_on = [aws_s3_bucket_versioning.logs]
}

data "aws_iam_policy_document" "logs" {
  statement {
    sid     = "DenyInsecureTransport"
    effect  = "Deny"
    actions = ["s3:*"]
    resources = [
      aws_s3_bucket.logs.arn,
      "${aws_s3_bucket.logs.arn}/*",
    ]

    principals {
      type        = "*"
      identifiers = ["*"]
    }

    condition {
      test     = "Bool"
      variable = "aws:SecureTransport"
      values   = ["false"]
    }
  }

  statement {
    sid       = "AlbAccessLogs"
    actions   = ["s3:PutObject"]
    resources = ["${aws_s3_bucket.logs.arn}/alb/AWSLogs/${local.account_id}/*"]

    principals {
      type        = "Service"
      identifiers = ["logdelivery.elasticloadbalancing.amazonaws.com"]
    }
  }

  statement {
    sid       = "AlbAccessLogsLegacyRegions"
    actions   = ["s3:PutObject"]
    resources = ["${aws_s3_bucket.logs.arn}/alb/AWSLogs/${local.account_id}/*"]

    principals {
      type        = "AWS"
      identifiers = [data.aws_elb_service_account.current.arn]
    }
  }

  statement {
    sid       = "S3ServerAccessLogs"
    actions   = ["s3:PutObject"]
    resources = ["${aws_s3_bucket.logs.arn}/s3/*"]

    principals {
      type        = "Service"
      identifiers = ["logging.s3.amazonaws.com"]
    }

    condition {
      test     = "StringEquals"
      variable = "aws:SourceAccount"
      values   = [local.account_id]
    }

    condition {
      test     = "ArnLike"
      variable = "aws:SourceArn"
      values   = [for name in values(local.app_buckets) : "arn:${local.partition}:s3:::${name}"]
    }
  }
}

resource "aws_s3_bucket_policy" "logs" {
  bucket = aws_s3_bucket.logs.id
  policy = data.aws_iam_policy_document.logs.json

  depends_on = [aws_s3_bucket_public_access_block.logs]
}

# -----------------------------------------------------------------------------------------------
# App buckets: attachments (kept) and exports (one day). Private, KMS-encrypted, TLS only.
# Browsers reach objects only through short-lived presigned GET URLs the API signs.
# -----------------------------------------------------------------------------------------------

resource "aws_s3_bucket" "app" {
  #checkov:skip=CKV_AWS_144:Single-region deployment; cross-region replication of attachments is a disaster-recovery choice left to the operator (it doubles storage and adds a second key).
  #checkov:skip=CKV2_AWS_62:The app does not consume S3 events (uploads are recorded by the API itself).
  for_each = local.app_buckets

  bucket = each.value
}

resource "aws_s3_bucket_ownership_controls" "app" {
  for_each = local.app_buckets

  bucket = aws_s3_bucket.app[each.key].id

  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

resource "aws_s3_bucket_public_access_block" "app" {
  for_each = local.app_buckets

  bucket = aws_s3_bucket.app[each.key].id

  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_server_side_encryption_configuration" "app" {
  for_each = local.app_buckets

  bucket = aws_s3_bucket.app[each.key].id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm     = "aws:kms"
      kms_master_key_id = var.kms_key_arn
    }
    # S3 Bucket Keys cut the KMS requests (and their cost) for every object operation.
    bucket_key_enabled = true
  }
}

resource "aws_s3_bucket_versioning" "app" {
  for_each = local.app_buckets

  bucket = aws_s3_bucket.app[each.key].id

  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_logging" "app" {
  for_each = local.app_buckets

  bucket        = aws_s3_bucket.app[each.key].id
  target_bucket = aws_s3_bucket.logs.id
  target_prefix = "s3/${each.key}/"
}

resource "aws_s3_bucket_lifecycle_configuration" "attachments" {
  bucket = aws_s3_bucket.app["attachments"].id

  rule {
    id     = "noncurrent-versions"
    status = "Enabled"

    filter {}

    # A deleted or replaced attachment stays recoverable for this long.
    noncurrent_version_expiration {
      noncurrent_days = var.attachment_noncurrent_retention_days
    }

    # Then the delete marker left behind is removed too.
    expiration {
      expired_object_delete_marker = true
    }

    abort_incomplete_multipart_upload {
      days_after_initiation = 1
    }
  }

  depends_on = [aws_s3_bucket_versioning.app]
}

resource "aws_s3_bucket_lifecycle_configuration" "exports" {
  bucket = aws_s3_bucket.app["exports"].id

  # CSV exports are delivered through presigned URLs that expire in minutes; keep them a day,
  # as the local stack does (docker/storage/init.sh).
  rule {
    id     = "expire-exports"
    status = "Enabled"

    filter {}

    expiration {
      days = 1
    }

    noncurrent_version_expiration {
      noncurrent_days = 1
    }

    abort_incomplete_multipart_upload {
      days_after_initiation = 1
    }
  }

  rule {
    id     = "remove-expired-delete-markers"
    status = "Enabled"

    filter {}

    expiration {
      expired_object_delete_marker = true
    }
  }

  depends_on = [aws_s3_bucket_versioning.app]
}

data "aws_iam_policy_document" "app_bucket" {
  for_each = local.app_buckets

  statement {
    sid       = "DenyInsecureTransport"
    effect    = "Deny"
    actions   = ["s3:*"]
    resources = [aws_s3_bucket.app[each.key].arn, "${aws_s3_bucket.app[each.key].arn}/*"]

    principals {
      type        = "*"
      identifiers = ["*"]
    }

    condition {
      test     = "Bool"
      variable = "aws:SecureTransport"
      values   = ["false"]
    }
  }

  statement {
    sid       = "DenyObjectsNotEncryptedWithTheBucketKey"
    effect    = "Deny"
    actions   = ["s3:PutObject"]
    resources = ["${aws_s3_bucket.app[each.key].arn}/*"]

    principals {
      type        = "*"
      identifiers = ["*"]
    }

    condition {
      test     = "StringNotEqualsIfExists"
      variable = "s3:x-amz-server-side-encryption-aws-kms-key-id"
      values   = [var.kms_key_arn]
    }
  }
}

resource "aws_s3_bucket_policy" "app" {
  for_each = local.app_buckets

  bucket = aws_s3_bucket.app[each.key].id
  policy = data.aws_iam_policy_document.app_bucket[each.key].json

  depends_on = [aws_s3_bucket_public_access_block.app]
}

# -----------------------------------------------------------------------------------------------
# What the api and the worker may do: put, read (presigned downloads are authorized as the
# signer) and delete objects in the two app buckets, with the bucket key.
# -----------------------------------------------------------------------------------------------

data "aws_iam_policy_document" "app_access" {
  statement {
    sid       = "AppObjects"
    actions   = ["s3:PutObject", "s3:GetObject", "s3:DeleteObject"]
    resources = [for bucket in aws_s3_bucket.app : "${bucket.arn}/*"]
  }

  statement {
    sid       = "AppObjectsKey"
    actions   = ["kms:GenerateDataKey", "kms:Decrypt"]
    resources = [var.kms_key_arn]

    condition {
      test     = "StringEquals"
      variable = "kms:ViaService"
      values   = ["s3.${data.aws_region.current.region}.amazonaws.com"]
    }
  }
}

resource "aws_iam_policy" "app_access" {
  name        = "${var.name}-app-storage"
  description = "SafetyBoard api and worker: objects in the attachments and exports buckets"
  policy      = data.aws_iam_policy_document.app_access.json
}

# Interim machine identity. The API builds its S3 client from S3_ACCESS_KEY_ID and
# S3_SECRET_ACCESS_KEY today, so it cannot use the task role yet. This user holds only the
# policy above; its access key is created out of band (never in Terraform state) and stored in
# the app's S3 credentials secret. Remove it once the app falls back to the SDK's default
# credential chain (the ECS task role); see docs/infrastructure.md.
resource "aws_iam_group" "interim_access" {
  count = var.create_interim_access_user ? 1 : 0

  name = "${var.name}-app-storage"
}

resource "aws_iam_group_policy_attachment" "interim_access" {
  count = var.create_interim_access_user ? 1 : 0

  group      = aws_iam_group.interim_access[0].name
  policy_arn = aws_iam_policy.app_access.arn
}

resource "aws_iam_user" "interim_access" {
  #checkov:skip=CKV_AWS_273:Interim machine user while the API requires static S3 keys (documented follow-up: use the task role); no console access, only the bucket policy, key created out of band.
  count = var.create_interim_access_user ? 1 : 0

  name = "${var.name}-app-storage"
}

resource "aws_iam_user_group_membership" "interim_access" {
  count = var.create_interim_access_user ? 1 : 0

  user   = aws_iam_user.interim_access[0].name
  groups = [aws_iam_group.interim_access[0].name]
}
