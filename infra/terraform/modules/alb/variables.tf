variable "name" {
  description = "Name of the load balancer and the web ACL (for example safetyboard-example); at most 32 characters."
  type        = string

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{1,30}[a-z0-9]$", var.name))
    error_message = "The name must be 3-32 lowercase letters, digits or hyphens, starting with a letter."
  }
}

variable "vpc_id" {
  description = "VPC of the load balancer."
  type        = string
}

variable "subnet_ids" {
  description = "Public subnets, in at least two AZs."
  type        = list(string)

  validation {
    condition     = length(var.subnet_ids) >= 2
    error_message = "An Application Load Balancer needs subnets in at least two availability zones."
  }
}

variable "certificate_arn" {
  description = "ACM certificate for the HTTPS listener (issued for the web host name, in the same region)."
  type        = string

  validation {
    condition     = can(regex("^arn:aws[a-z-]*:acm:[a-z0-9-]+:[0-9]{12}:certificate/[0-9a-f-]+$", var.certificate_arn))
    error_message = "Must be an ACM certificate ARN."
  }
}

variable "ssl_policy" {
  description = "TLS security policy of the HTTPS listener: TLS 1.3 and 1.2 with forward-secret AEAD ciphers only by default."
  type        = string
  default     = "ELBSecurityPolicy-TLS13-1-2-Res-2021-06"

  validation {
    condition     = can(regex("^ELBSecurityPolicy-TLS13-1-[23]-", var.ssl_policy))
    error_message = "Use a TLS 1.3 policy (ELBSecurityPolicy-TLS13-1-2-* or ELBSecurityPolicy-TLS13-1-3-*)."
  }
}

variable "access_logs_bucket" {
  description = "S3 bucket for access logs (SSE-S3, with a policy that lets ELB write under alb/)."
  type        = string
}

variable "target_port" {
  description = "Port of the targets (the web container)."
  type        = number

  validation {
    condition     = var.target_port >= 1 && var.target_port <= 65535
    error_message = "Must be a TCP port."
  }
}

variable "target_security_group_id" {
  description = "Security group of the targets; the only egress destination of the load balancer."
  type        = string
}

variable "idle_timeout_seconds" {
  description = "Connection idle timeout. Must exceed the API's 25-second server-sent-events heartbeat."
  type        = number
  default     = 60

  validation {
    condition     = var.idle_timeout_seconds > 25 && var.idle_timeout_seconds <= 4000
    error_message = "Use more than 25 seconds (the SSE heartbeat) and at most 4000."
  }
}

variable "deletion_protection" {
  description = "Refuse to delete the load balancer until this is turned off."
  type        = bool
  default     = true
}

variable "waf_rate_limit_per_5_minutes" {
  description = "Requests one client IP may send in 5 minutes before the WAF blocks it (the app's own per-IP and per-user limits apply below this)."
  type        = number
  default     = 2000

  validation {
    condition     = var.waf_rate_limit_per_5_minutes >= 100 && var.waf_rate_limit_per_5_minutes <= 2000000000
    error_message = "WAF rate limits are 100 to 2,000,000,000 requests."
  }
}

variable "logs_kms_key_arn" {
  description = "KMS key for the WAF log group (its policy must allow CloudWatch Logs)."
  type        = string

  validation {
    condition     = can(regex("^arn:aws[a-z-]*:kms:[a-z0-9-]+:[0-9]{12}:key/[0-9a-f-]+$", var.logs_kms_key_arn))
    error_message = "Must be a KMS key ARN."
  }
}

variable "log_retention_days" {
  description = "Days to keep WAF logs (blocked and counted requests)."
  type        = number
  default     = 365

  validation {
    condition     = contains([1, 3, 5, 7, 14, 30, 60, 90, 120, 150, 180, 365, 400, 545, 731, 1096, 1827, 2192, 2557, 2922, 3288, 3653], var.log_retention_days)
    error_message = "Must be a retention period CloudWatch Logs accepts."
  }
}
