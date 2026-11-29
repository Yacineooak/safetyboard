data "aws_partition" "current" {}

locals {
  engine_major = split(".", var.engine_version)[0]
}

resource "aws_db_subnet_group" "this" {
  name        = var.name
  description = "Isolated data subnets for ${var.name}"
  subnet_ids  = var.subnet_ids
}

resource "aws_security_group" "this" {
  name        = "${var.name}-postgres"
  description = "PostgreSQL: reachable only from the listed security groups"
  vpc_id      = var.vpc_id

  tags = { Name = "${var.name}-postgres" }
}

resource "aws_vpc_security_group_ingress_rule" "clients" {
  for_each = var.allowed_security_group_ids

  security_group_id            = aws_security_group.this.id
  description                  = "PostgreSQL from ${each.key}"
  ip_protocol                  = "tcp"
  from_port                    = 5432
  to_port                      = 5432
  referenced_security_group_id = each.value
}

# No egress rule: the database never opens connections, and replies to inbound connections are
# allowed by connection tracking.

resource "aws_db_parameter_group" "this" {
  name        = "${var.name}-postgres${local.engine_major}"
  family      = "postgres${local.engine_major}"
  description = "SafetyBoard PostgreSQL ${local.engine_major}: TLS required, connection and slow-query logging"

  # Plain-text connections are refused (the app connects with sslmode in DATABASE_URL).
  parameter {
    name  = "rds.force_ssl"
    value = "1"
  }

  parameter {
    name  = "ssl_min_protocol_version"
    value = "TLSv1.2"
  }

  parameter {
    name  = "log_connections"
    value = "1"
  }

  parameter {
    name  = "log_disconnections"
    value = "1"
  }

  # Schema changes are logged; data statements are not, because their parameters would copy
  # incident text (personal data) into the logs. Slow statements are logged by duration.
  parameter {
    name  = "log_statement"
    value = "ddl"
  }

  parameter {
    name  = "log_min_duration_statement"
    value = tostring(var.slow_query_log_ms)
  }

  lifecycle {
    create_before_destroy = true
  }
}

# RDS creates these groups on first export if they are missing, unencrypted and kept forever.
# Creating them first sets the key and the retention.
resource "aws_cloudwatch_log_group" "exports" {
  for_each = toset(["postgresql", "upgrade"])

  name              = "/aws/rds/instance/${var.name}/${each.key}"
  retention_in_days = var.log_retention_days
  kms_key_id        = var.logs_kms_key_arn
}

data "aws_iam_policy_document" "monitoring_assume" {
  statement {
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["monitoring.rds.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "monitoring" {
  name               = "${var.name}-rds-monitoring"
  assume_role_policy = data.aws_iam_policy_document.monitoring_assume.json
}

resource "aws_iam_role_policy_attachment" "monitoring" {
  role       = aws_iam_role.monitoring.name
  policy_arn = "arn:${data.aws_partition.current.partition}:iam::aws:policy/service-role/AmazonRDSEnhancedMonitoringRole"
}

resource "aws_db_instance" "this" {
  identifier     = var.name
  engine         = "postgres"
  engine_version = var.engine_version
  instance_class = var.instance_class

  # The master user is an administrator for bootstrap and break-glass only. RDS generates its
  # password and keeps it in Secrets Manager (rotated by RDS); it never enters variables or state.
  username                      = var.master_username
  manage_master_user_password   = true
  master_user_secret_kms_key_id = var.secrets_kms_key_arn

  # The application database and its roles are created by the bootstrap SQL in
  # docs/infrastructure.md, owned by safetyboard_owner as in docker/postgres/init.
  port = 5432

  storage_type          = "gp3"
  allocated_storage     = var.allocated_storage
  max_allocated_storage = var.max_allocated_storage
  storage_encrypted     = true
  kms_key_id            = var.kms_key_arn

  multi_az               = var.multi_az
  db_subnet_group_name   = aws_db_subnet_group.this.name
  vpc_security_group_ids = [aws_security_group.this.id]
  publicly_accessible    = false
  network_type           = "IPV4"
  parameter_group_name   = aws_db_parameter_group.this.name
  ca_cert_identifier     = "rds-ca-rsa2048-g1"

  iam_database_authentication_enabled = true

  backup_retention_period   = var.backup_retention_days
  backup_window             = "03:00-04:00"
  maintenance_window        = "sun:04:30-sun:05:30"
  copy_tags_to_snapshot     = true
  delete_automated_backups  = false
  deletion_protection       = true
  skip_final_snapshot       = false
  final_snapshot_identifier = "${var.name}-final"

  auto_minor_version_upgrade  = true
  allow_major_version_upgrade = false
  apply_immediately           = false

  enabled_cloudwatch_logs_exports = ["postgresql", "upgrade"]
  monitoring_interval             = 60
  monitoring_role_arn             = aws_iam_role.monitoring.arn

  # Database Insights standard mode keeps 7 days of Performance Insights data at no charge.
  database_insights_mode                = "standard"
  performance_insights_enabled          = true
  performance_insights_kms_key_id       = var.kms_key_arn
  performance_insights_retention_period = 7

  depends_on = [aws_cloudwatch_log_group.exports]
}

# Connection URLs of the two login roles, as the app reads them (DATABASE_URL and
# DATABASE_OWNER_URL). Created empty: an operator stores each value after the bootstrap SQL has
# set the role's password, so no database password is ever in Terraform variables or state.
resource "aws_secretsmanager_secret" "connection_url" {
  #checkov:skip=CKV2_AWS_57:Holds a connection URL for a role whose password is set by SQL; RDS rotation Lambdas expect the RDS JSON secret format. Rotated by the runbook in docs/infrastructure.md.
  for_each = {
    app   = "DATABASE_URL of safetyboard_app, the runtime role (api and worker)"
    owner = "DATABASE_OWNER_URL of safetyboard_owner, the schema owner (migrate task only)"
  }

  name                    = "${var.name}/database-url/${each.key}"
  description             = each.value
  kms_key_id              = var.secrets_kms_key_arn
  recovery_window_in_days = 30
}
