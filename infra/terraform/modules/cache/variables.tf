variable "name" {
  description = "Replication group ID, also the name prefix of its resources (for example safetyboard-example)."
  type        = string

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{1,38}[a-z0-9]$", var.name)) && !strcontains(var.name, "--")
    error_message = "The name must be 3-40 lowercase letters, digits or single hyphens, starting with a letter."
  }
}

variable "vpc_id" {
  description = "VPC of the cache security group."
  type        = string
}

variable "subnet_ids" {
  description = "Isolated data subnets, in at least two AZs."
  type        = list(string)

  validation {
    condition     = length(var.subnet_ids) >= 2
    error_message = "Multi-AZ failover needs subnets in at least two availability zones."
  }
}

variable "allowed_security_group_ids" {
  description = "Security groups allowed to connect on 6379, keyed by a static label (for example api, worker)."
  type        = map(string)
  default     = {}
}

variable "engine_version" {
  description = "Valkey version (major.minor). Valkey speaks the Redis protocol the app's ioredis and BullMQ clients use."
  type        = string
  default     = "8.1"

  validation {
    condition     = can(regex("^[7-9]\\.[0-9]+$", var.engine_version))
    error_message = "Use a Valkey major.minor version such as 8.1."
  }
}

variable "node_type" {
  description = "Cache node type."
  type        = string
  default     = "cache.t4g.micro"

  validation {
    condition     = can(regex("^cache\\.[a-z0-9]+\\.[a-z0-9]+$", var.node_type))
    error_message = "Must be an ElastiCache node type such as cache.t4g.micro."
  }
}

variable "node_count" {
  description = "Nodes in the replication group: one primary plus 1-5 replicas, spread across AZs with automatic failover."
  type        = number
  default     = 2

  validation {
    condition     = var.node_count >= 2 && var.node_count <= 6 && floor(var.node_count) == var.node_count
    error_message = "Use 2 to 6 nodes: losing the only node would lose queued jobs and stop the API (rate limits fail closed)."
  }
}

variable "snapshot_retention_days" {
  description = "Days of daily snapshots to keep (queued jobs and rate-limit counters)."
  type        = number
  default     = 7

  validation {
    condition     = var.snapshot_retention_days >= 1 && var.snapshot_retention_days <= 35
    error_message = "Keep 1 to 35 days of snapshots."
  }
}

variable "auth_token_version" {
  description = "Version of the generated AUTH token. Increase it to generate and apply a new token (rotation)."
  type        = number
  default     = 1

  validation {
    condition     = var.auth_token_version >= 1 && floor(var.auth_token_version) == var.auth_token_version
    error_message = "The version is a whole number from 1."
  }
}

variable "kms_key_arn" {
  description = "KMS key for data at rest and snapshots."
  type        = string

  validation {
    condition     = can(regex("^arn:aws[a-z-]*:kms:[a-z0-9-]+:[0-9]{12}:key/[0-9a-f-]+$", var.kms_key_arn))
    error_message = "Must be a KMS key ARN."
  }
}

variable "secrets_kms_key_arn" {
  description = "KMS key for the REDIS_URL secret."
  type        = string

  validation {
    condition     = can(regex("^arn:aws[a-z-]*:kms:[a-z0-9-]+:[0-9]{12}:key/[0-9a-f-]+$", var.secrets_kms_key_arn))
    error_message = "Must be a KMS key ARN."
  }
}

variable "logs_kms_key_arn" {
  description = "KMS key for the slow-log and engine-log groups (its policy must allow CloudWatch Logs)."
  type        = string

  validation {
    condition     = can(regex("^arn:aws[a-z-]*:kms:[a-z0-9-]+:[0-9]{12}:key/[0-9a-f-]+$", var.logs_kms_key_arn))
    error_message = "Must be a KMS key ARN."
  }
}

variable "log_retention_days" {
  description = "Days to keep the cache logs."
  type        = number
  default     = 365

  validation {
    condition     = contains([1, 3, 5, 7, 14, 30, 60, 90, 120, 150, 180, 365, 400, 545, 731, 1096, 1827, 2192, 2557, 2922, 3288, 3653], var.log_retention_days)
    error_message = "Must be a retention period CloudWatch Logs accepts."
  }
}
