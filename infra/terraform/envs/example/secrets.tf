# Application secrets that are not tied to one module. Database URLs live in the database module
# and REDIS_URL in the cache module.

# Values that come from outside AWS or from a human: created empty, filled out of band
# (docs/infrastructure.md), so they never pass through Terraform variables or state.
resource "aws_secretsmanager_secret" "out_of_band" {
  #checkov:skip=CKV2_AWS_57:Values issued by external systems (the OIDC provider, the mail relay) or an IAM access key; they are rotated at their source by the runbook in docs/infrastructure.md.
  for_each = {
    oidc-client-secret = "OIDC_CLIENT_SECRET of the web client, from the OIDC provider"
    smtp-url           = "SMTP_URL (smtps:// with credentials) of the mail relay, for the worker"
    s3-credentials     = "Interim S3 access key of the storage user, JSON {\"access_key_id\":...,\"secret_access_key\":...}"
  }

  name                    = "${local.name}/${each.key}"
  description             = each.value
  kms_key_id              = module.kms["secrets"].key_arn
  recovery_window_in_days = 30
}

# SESSION_SECRET seals the BFF's session cookies. Generated during the apply as an ephemeral
# value and written through a write-only argument: it is never in the plan or the state.
# Increasing session_secret_version rotates it (every signed-in user is signed out).
ephemeral "random_password" "session" {
  length  = 64
  special = false
}

resource "aws_secretsmanager_secret" "session" {
  #checkov:skip=CKV2_AWS_57:Rotated by increasing session_secret_version (write-only value); rotation signs every user out, so it is a deliberate operation rather than a schedule.
  name                    = "${local.name}/session-secret"
  description             = "SESSION_SECRET of the web BFF (iron-session)"
  kms_key_id              = module.kms["secrets"].key_arn
  recovery_window_in_days = 30
}

resource "aws_secretsmanager_secret_version" "session" {
  secret_id                = aws_secretsmanager_secret.session.id
  secret_string_wo         = ephemeral.random_password.session.result
  secret_string_wo_version = var.session_secret_version
}
