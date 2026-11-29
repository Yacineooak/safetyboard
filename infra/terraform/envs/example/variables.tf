# -----------------------------------------------------------------------------------------------
# Account and naming
# -----------------------------------------------------------------------------------------------

variable "region" {
  description = "AWS region of every resource. The cost estimate in docs/infrastructure.md is for us-east-1."
  type        = string
  default     = "us-east-1"

  validation {
    condition     = can(regex("^[a-z]{2}(-gov)?-[a-z]+-[0-9]$", var.region))
    error_message = "Must be an AWS region name such as us-east-1 or eu-west-3."
  }
}

variable "environment" {
  description = "Environment name; resources are named safetyboard-<environment> and tagged with it."
  type        = string
  default     = "example"

  validation {
    condition     = can(regex("^[a-z][a-z0-9]{1,11}$", var.environment))
    error_message = "Use 2-12 lowercase letters or digits, starting with a letter."
  }
}

variable "allowed_account_ids" {
  description = "AWS account IDs this configuration may run against (provider guard). Empty disables the guard."
  type        = list(string)
  default     = []

  validation {
    condition     = alltrue([for id in var.allowed_account_ids : can(regex("^[0-9]{12}$", id))])
    error_message = "Account IDs are 12 digits."
  }
}

# -----------------------------------------------------------------------------------------------
# Network
# -----------------------------------------------------------------------------------------------

variable "vpc_cidr" {
  description = "IPv4 CIDR of the VPC (/16 to /20)."
  type        = string
  default     = "10.40.0.0/16"

  validation {
    condition     = can(cidrhost(var.vpc_cidr, 0))
    error_message = "Must be a valid IPv4 CIDR block."
  }
}

variable "availability_zones" {
  description = "Availability zones to span (2-4 zone names in var.region). The cost estimate assumes two."
  type        = list(string)
  default     = ["us-east-1a", "us-east-1b"]

  validation {
    condition     = length(var.availability_zones) >= 2 && length(var.availability_zones) <= 4 && alltrue([for az in var.availability_zones : startswith(az, var.region)])
    error_message = "Use 2 to 4 zones of var.region (for example us-east-1a and us-east-1b)."
  }
}

variable "single_nat_gateway" {
  description = "One NAT gateway for all AZs (cheaper, loses outbound traffic if that AZ fails) instead of one per AZ."
  type        = bool
  default     = false
}

variable "interface_endpoints" {
  description = "Interface VPC endpoints to add (for example [\"ecr.api\", \"ecr.dkr\", \"logs\", \"secretsmanager\"]); each has an hourly charge per AZ."
  type        = list(string)
  default     = []

  validation {
    condition     = alltrue([for s in var.interface_endpoints : can(regex("^[a-z0-9][a-z0-9.-]*$", s))])
    error_message = "Use service suffixes such as ecr.api, without the com.amazonaws.<region> prefix."
  }
}

# -----------------------------------------------------------------------------------------------
# Public entry point
# -----------------------------------------------------------------------------------------------

variable "domain_name" {
  description = "Host name browsers use for the app (APP_ORIGIN is https://<domain_name>). Point it at the alb_dns_name output."
  type        = string

  validation {
    condition     = can(regex("^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z]{2,63}$", var.domain_name))
    error_message = "Must be a lowercase DNS host name such as safetyboard.example.com."
  }
}

variable "certificate_arn" {
  description = "ACM certificate for domain_name, issued in var.region (DNS-validated outside this configuration)."
  type        = string

  validation {
    condition     = can(regex("^arn:aws[a-z-]*:acm:[a-z0-9-]+:[0-9]{12}:certificate/[0-9a-f-]+$", var.certificate_arn))
    error_message = "Must be an ACM certificate ARN."
  }
}

variable "waf_rate_limit_per_5_minutes" {
  description = "Requests per client IP per 5 minutes before the WAF blocks it."
  type        = number
  default     = 2000

  validation {
    condition     = var.waf_rate_limit_per_5_minutes >= 100
    error_message = "WAF rate limits start at 100 requests."
  }
}

# -----------------------------------------------------------------------------------------------
# Identity provider (external; this configuration does not deploy Keycloak)
# -----------------------------------------------------------------------------------------------

variable "oidc_issuer" {
  description = "OIDC issuer, exactly as in the tokens' iss claim, without a trailing slash (for Keycloak: https://<host>/realms/<realm>)."
  type        = string

  validation {
    condition     = can(regex("^https://[^/?#]+(/[^?#]*[^/?#])?$", var.oidc_issuer))
    error_message = "Must be an https:// URL without a trailing slash, query or fragment."
  }
}

variable "oidc_client_id" {
  description = "Client ID of the web BFF at the OIDC provider (confidential client, Authorization Code + PKCE)."
  type        = string
  default     = "safetyboard-web"

  validation {
    condition     = length(var.oidc_client_id) > 0
    error_message = "The client ID cannot be empty."
  }
}

variable "oidc_audience" {
  description = "Audience the API requires in access tokens (AUTH_AUDIENCE)."
  type        = string
  default     = "safetyboard-api"

  validation {
    condition     = length(var.oidc_audience) > 0
    error_message = "The audience cannot be empty."
  }
}

variable "oidc_jwks_url" {
  description = "JWKS URL of the provider. null uses the API default, the Keycloak path <issuer>/protocol/openid-connect/certs; set it for other providers."
  type        = string
  default     = null

  validation {
    condition     = var.oidc_jwks_url == null || can(regex("^https://", var.oidc_jwks_url))
    error_message = "Must be an https:// URL."
  }
}

# -----------------------------------------------------------------------------------------------
# Images and services
# -----------------------------------------------------------------------------------------------

variable "web_image" {
  description = "Web image to run: an immutable tag in the web repository (a commit SHA) or a digest (sha256:...)."
  type        = string

  validation {
    condition     = can(regex("^(sha256:[0-9a-f]{64}|[A-Za-z0-9_][A-Za-z0-9_.-]{0,127})$", var.web_image)) && var.web_image != "latest"
    error_message = "Use an immutable tag (not latest) or sha256:<64 hex digits>."
  }
}

variable "api_image" {
  description = "API image (also used by the worker and the migrate task): an immutable tag or a digest (sha256:...)."
  type        = string

  validation {
    condition     = can(regex("^(sha256:[0-9a-f]{64}|[A-Za-z0-9_][A-Za-z0-9_.-]{0,127})$", var.api_image)) && var.api_image != "latest"
    error_message = "Use an immutable tag (not latest) or sha256:<64 hex digits>."
  }
}

variable "cpu_architecture" {
  description = "CPU architecture of the images and tasks: X86_64, or ARM64 (Graviton, cheaper, needs arm64 images)."
  type        = string
  default     = "X86_64"

  validation {
    condition     = contains(["X86_64", "ARM64"], var.cpu_architecture)
    error_message = "Must be X86_64 or ARM64."
  }
}

variable "web_desired_count" {
  description = "Web tasks (0.5 vCPU, 1 GiB each)."
  type        = number
  default     = 2

  validation {
    condition     = var.web_desired_count >= 1
    error_message = "Run at least one web task."
  }
}

variable "api_desired_count" {
  description = "API tasks (0.5 vCPU, 1 GiB each)."
  type        = number
  default     = 2

  validation {
    condition     = var.api_desired_count >= 1
    error_message = "Run at least one API task."
  }
}

variable "worker_desired_count" {
  description = "Worker tasks (0.25 vCPU, 0.5 GiB each). BullMQ spreads jobs across them; schedulers are deduplicated."
  type        = number
  default     = 1

  validation {
    condition     = var.worker_desired_count >= 1
    error_message = "Run at least one worker task, or exports stay queued."
  }
}

variable "ecr_enhanced_scanning" {
  description = "Use Amazon Inspector enhanced scanning for the registry (continuous rescans, charged per image) instead of basic scan on push."
  type        = bool
  default     = false
}

# -----------------------------------------------------------------------------------------------
# Data stores
# -----------------------------------------------------------------------------------------------

variable "db_instance_class" {
  description = "RDS instance class."
  type        = string
  default     = "db.t4g.medium"

  validation {
    condition     = startswith(var.db_instance_class, "db.")
    error_message = "Must be an RDS instance class (db.*)."
  }
}

variable "db_allocated_storage" {
  description = "Initial RDS gp3 storage in GiB."
  type        = number
  default     = 20

  validation {
    condition     = var.db_allocated_storage >= 20
    error_message = "RDS gp3 storage starts at 20 GiB."
  }
}

variable "db_max_allocated_storage" {
  description = "Storage autoscaling ceiling in GiB."
  type        = number
  default     = 100

  validation {
    condition     = var.db_max_allocated_storage > var.db_allocated_storage
    error_message = "The ceiling must be above the initial storage."
  }
}

variable "db_multi_az" {
  description = "Keep a standby in a second AZ with automatic failover (doubles the database price)."
  type        = bool
  default     = true
}

variable "db_admin_security_group_ids" {
  description = "Extra security groups allowed to reach PostgreSQL, keyed by a static label: a temporary administration host for the bootstrap SQL. Empty otherwise."
  type        = map(string)
  default     = {}

  validation {
    condition     = alltrue([for id in values(var.db_admin_security_group_ids) : can(regex("^sg-[0-9a-f]+$", id))])
    error_message = "Values are security group IDs (sg-...)."
  }
}

variable "db_backup_retention_days" {
  description = "Days of automated RDS backups (point-in-time recovery window)."
  type        = number
  default     = 14

  validation {
    condition     = var.db_backup_retention_days >= 7 && var.db_backup_retention_days <= 35
    error_message = "Keep 7 to 35 days of backups."
  }
}

variable "cache_node_type" {
  description = "ElastiCache node type."
  type        = string
  default     = "cache.t4g.micro"

  validation {
    condition     = startswith(var.cache_node_type, "cache.")
    error_message = "Must be an ElastiCache node type (cache.*)."
  }
}

variable "cache_node_count" {
  description = "ElastiCache nodes (a primary plus replicas, with Multi-AZ failover)."
  type        = number
  default     = 2

  validation {
    condition     = var.cache_node_count >= 2 && var.cache_node_count <= 6
    error_message = "Use 2 to 6 nodes."
  }
}

# -----------------------------------------------------------------------------------------------
# Mail, logs, secrets
# -----------------------------------------------------------------------------------------------

variable "mail_from" {
  description = "From address of the overdue-action reminders (MAIL_FROM)."
  type        = string
  default     = "SafetyBoard <no-reply@safetyboard.example>"

  validation {
    condition     = strcontains(var.mail_from, "@")
    error_message = "Must contain an email address."
  }
}

variable "smtp_port" {
  description = "Port of the SMTP relay in SMTP_URL: 465 (implicit TLS, smtps://) or 587 (STARTTLS)."
  type        = number
  default     = 465

  validation {
    condition     = contains([465, 587], var.smtp_port)
    error_message = "Use 465 or 587; port 25 is throttled on AWS and unencrypted."
  }
}

variable "log_retention_days" {
  description = "Days to keep every CloudWatch log group (containers, flow logs, RDS, ElastiCache, WAF)."
  type        = number
  default     = 365

  validation {
    condition     = contains([1, 3, 5, 7, 14, 30, 60, 90, 120, 150, 180, 365, 400, 545, 731, 1096, 1827, 2192, 2557, 2922, 3288, 3653], var.log_retention_days)
    error_message = "Must be a retention period CloudWatch Logs accepts."
  }
}

variable "session_secret_version" {
  description = "Version of the generated SESSION_SECRET. Increase it to rotate the secret (signs every user out)."
  type        = number
  default     = 1

  validation {
    condition     = var.session_secret_version >= 1 && floor(var.session_secret_version) == var.session_secret_version
    error_message = "The version is a whole number from 1."
  }
}
