variable "name" {
  description = "Identifier of the DB instance, also the name prefix of its resources (for example safetyboard-example)."
  type        = string

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{1,50}[a-z0-9]$", var.name)) && !strcontains(var.name, "--")
    error_message = "The name must be 3-52 lowercase letters, digits or single hyphens, starting with a letter."
  }
}

variable "vpc_id" {
  description = "VPC of the database security group."
  type        = string
}

variable "subnet_ids" {
  description = "Isolated data subnets, in at least two AZs."
  type        = list(string)

  validation {
    condition     = length(var.subnet_ids) >= 2
    error_message = "RDS needs subnets in at least two availability zones."
  }
}

variable "allowed_security_group_ids" {
  description = "Security groups allowed to connect on 5432, keyed by a static label (for example api, worker, migrate)."
  type        = map(string)
  default     = {}
}

variable "engine_version" {
  description = "PostgreSQL version: a major (\"16\", minors are upgraded automatically) or an exact minor. The local stack and the integration tests run PostgreSQL 16."
  type        = string
  default     = "16"

  validation {
    condition     = can(regex("^1[6-9](\\.[0-9]+)?$", var.engine_version))
    error_message = "Use PostgreSQL 16 or newer, as a major (16) or a minor (16.6)."
  }
}

variable "instance_class" {
  description = "DB instance class. Burstable classes (db.t4g.*) bill CPU credits beyond their baseline."
  type        = string
  default     = "db.t4g.medium"

  validation {
    condition     = can(regex("^db\\.[a-z0-9]+\\.[a-z0-9]+$", var.instance_class))
    error_message = "Must be an RDS instance class such as db.t4g.medium or db.m7g.large."
  }
}

variable "allocated_storage" {
  description = "Initial gp3 storage in GiB."
  type        = number
  default     = 20

  validation {
    condition     = var.allocated_storage >= 20 && var.allocated_storage <= 65536
    error_message = "gp3 storage for RDS PostgreSQL is 20 to 65536 GiB."
  }
}

variable "max_allocated_storage" {
  description = "Ceiling for storage autoscaling in GiB (must be above allocated_storage)."
  type        = number
  default     = 100

  validation {
    condition     = var.max_allocated_storage >= 21 && var.max_allocated_storage <= 65536
    error_message = "The storage ceiling must be 21 to 65536 GiB."
  }
}

variable "multi_az" {
  description = "Keep a synchronous standby in a second AZ with automatic failover. Doubles the instance and storage price."
  type        = bool
  default     = true
}

variable "master_username" {
  description = "User name of the RDS master user (an administrator used for bootstrap only; not a secret)."
  type        = string
  default     = "safetyboard_admin"

  validation {
    condition     = can(regex("^[a-z][a-z0-9_]{0,62}$", var.master_username)) && !contains(["postgres", "admin", "rdsadmin", "safetyboard_owner", "safetyboard_app"], var.master_username)
    error_message = "Use a lowercase identifier that is not a reserved name or one of the application roles."
  }
}

variable "backup_retention_days" {
  description = "Days of automated backups and point-in-time recovery."
  type        = number
  default     = 14

  validation {
    condition     = var.backup_retention_days >= 7 && var.backup_retention_days <= 35
    error_message = "Keep 7 to 35 days of backups."
  }
}

variable "slow_query_log_ms" {
  description = "Log statements that run longer than this many milliseconds (log_min_duration_statement)."
  type        = number
  default     = 1000

  validation {
    condition     = var.slow_query_log_ms >= 100
    error_message = "Use at least 100 ms, so normal traffic is not logged."
  }
}

variable "kms_key_arn" {
  description = "KMS key for storage, snapshots and Performance Insights."
  type        = string

  validation {
    condition     = can(regex("^arn:aws[a-z-]*:kms:[a-z0-9-]+:[0-9]{12}:key/[0-9a-f-]+$", var.kms_key_arn))
    error_message = "Must be a KMS key ARN."
  }
}

variable "secrets_kms_key_arn" {
  description = "KMS key for the Secrets Manager secrets (master user secret and connection URLs)."
  type        = string

  validation {
    condition     = can(regex("^arn:aws[a-z-]*:kms:[a-z0-9-]+:[0-9]{12}:key/[0-9a-f-]+$", var.secrets_kms_key_arn))
    error_message = "Must be a KMS key ARN."
  }
}

variable "logs_kms_key_arn" {
  description = "KMS key for the exported PostgreSQL log groups (its policy must allow CloudWatch Logs)."
  type        = string

  validation {
    condition     = can(regex("^arn:aws[a-z-]*:kms:[a-z0-9-]+:[0-9]{12}:key/[0-9a-f-]+$", var.logs_kms_key_arn))
    error_message = "Must be a KMS key ARN."
  }
}

variable "log_retention_days" {
  description = "Days to keep the exported PostgreSQL logs."
  type        = number
  default     = 365

  validation {
    condition     = contains([1, 3, 5, 7, 14, 30, 60, 90, 120, 150, 180, 365, 400, 545, 731, 1096, 1827, 2192, 2557, 2922, 3288, 3653], var.log_retention_days)
    error_message = "Must be a retention period CloudWatch Logs accepts."
  }
}
