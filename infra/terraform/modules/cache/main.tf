locals {
  engine_major = split(".", var.engine_version)[0]
}

resource "aws_elasticache_subnet_group" "this" {
  name        = var.name
  description = "Isolated data subnets for ${var.name}"
  subnet_ids  = var.subnet_ids
}

resource "aws_security_group" "this" {
  name        = "${var.name}-valkey"
  description = "Valkey (Redis protocol): reachable only from the listed security groups"
  vpc_id      = var.vpc_id

  tags = { Name = "${var.name}-valkey" }
}

resource "aws_vpc_security_group_ingress_rule" "clients" {
  for_each = var.allowed_security_group_ids

  security_group_id            = aws_security_group.this.id
  description                  = "Valkey from ${each.key}"
  ip_protocol                  = "tcp"
  from_port                    = 6379
  to_port                      = 6379
  referenced_security_group_id = each.value
}

resource "aws_elasticache_parameter_group" "this" {
  name        = "${var.name}-valkey${local.engine_major}"
  family      = "valkey${local.engine_major}"
  description = "SafetyBoard: BullMQ queues need keys that are never evicted"

  # BullMQ requires noeviction: an evicted job key silently loses a job. Memory pressure then
  # surfaces as write errors, which the API maps to 503.
  parameter {
    name  = "maxmemory-policy"
    value = "noeviction"
  }

  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_cloudwatch_log_group" "this" {
  for_each = toset(["slow-log", "engine-log"])

  name              = "/${var.name}/elasticache/${each.key}"
  retention_in_days = var.log_retention_days
  kms_key_id        = var.logs_kms_key_arn
}

# The AUTH token exists only during an apply: it is generated as an ephemeral value and handed
# to ElastiCache and to the REDIS_URL secret through write-only arguments, so it is never stored
# in the plan or the state. Bump auth_token_version to rotate it.
ephemeral "random_password" "auth_token" {
  length  = 64
  special = false
}

resource "aws_elasticache_replication_group" "this" {
  #checkov:skip=CKV_AWS_31:The AUTH token is set with the write-only auth_token_wo argument (kept out of state), which this check does not recognize; transit encryption is required.
  replication_group_id = var.name
  description          = "SafetyBoard rate limits, BullMQ queues and live-event pub/sub"

  engine               = "valkey"
  engine_version       = var.engine_version
  node_type            = var.node_type
  parameter_group_name = aws_elasticache_parameter_group.this.name
  port                 = 6379

  # Cluster mode stays off: BullMQ's multi-key commands need every key of a queue on one shard.
  cluster_mode               = "disabled"
  num_cache_clusters         = var.node_count
  automatic_failover_enabled = true
  multi_az_enabled           = true

  subnet_group_name  = aws_elasticache_subnet_group.this.name
  security_group_ids = [aws_security_group.this.id]
  network_type       = "ipv4"

  at_rest_encryption_enabled = true
  kms_key_id                 = var.kms_key_arn
  transit_encryption_enabled = true
  transit_encryption_mode    = "required"

  auth_token_wo         = ephemeral.random_password.auth_token.result
  auth_token_wo_version = var.auth_token_version
  # On rotation the old token stays valid until the services have picked up the new secret.
  auth_token_update_strategy = "ROTATE"

  snapshot_retention_limit  = var.snapshot_retention_days
  snapshot_window           = "02:00-03:00"
  maintenance_window        = "sun:05:30-sun:06:30"
  final_snapshot_identifier = "${var.name}-final"

  auto_minor_version_upgrade = true
  apply_immediately          = false

  log_delivery_configuration {
    destination      = aws_cloudwatch_log_group.this["slow-log"].name
    destination_type = "cloudwatch-logs"
    log_format       = "json"
    log_type         = "slow-log"
  }

  log_delivery_configuration {
    destination      = aws_cloudwatch_log_group.this["engine-log"].name
    destination_type = "cloudwatch-logs"
    log_format       = "json"
    log_type         = "engine-log"
  }
}

resource "aws_secretsmanager_secret" "url" {
  #checkov:skip=CKV2_AWS_57:The AUTH token is rotated by bumping auth_token_version (write-only); a rotation Lambda cannot change the ElastiCache token and the secret together.
  name                    = "${var.name}/redis-url"
  description             = "REDIS_URL (rediss://, AUTH token) for the api and the worker"
  kms_key_id              = var.secrets_kms_key_arn
  recovery_window_in_days = 30
}

resource "aws_secretsmanager_secret_version" "url" {
  secret_id = aws_secretsmanager_secret.url.id

  # An empty user name makes the client send AUTH <token>, the form ElastiCache AUTH tokens use.
  secret_string_wo         = "rediss://:${ephemeral.random_password.auth_token.result}@${aws_elasticache_replication_group.this.primary_endpoint_address}:${aws_elasticache_replication_group.this.port}/0"
  secret_string_wo_version = var.auth_token_version
}
