variable "name" {
  description = "Name prefix for every resource (for example safetyboard-example)."
  type        = string

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{1,30}[a-z0-9]$", var.name))
    error_message = "The name must be 3-32 lowercase letters, digits or hyphens, starting with a letter."
  }
}

variable "cidr_block" {
  description = "IPv4 CIDR of the VPC, a /16 to /20. It is split into three tiers of one subnet per AZ."
  type        = string
  default     = "10.40.0.0/16"

  validation {
    condition = (
      can(cidrhost(var.cidr_block, 0)) &&
      tonumber(split("/", var.cidr_block)[1]) >= 16 &&
      tonumber(split("/", var.cidr_block)[1]) <= 20
    )
    error_message = "The VPC CIDR must be a valid IPv4 block with a prefix length from /16 to /20."
  }
}

variable "availability_zones" {
  description = "Availability zone names to span (2-4 zones of the provider's region). RDS, ElastiCache and the load balancer need at least two."
  type        = list(string)

  validation {
    condition = (
      length(var.availability_zones) >= 2 &&
      length(var.availability_zones) <= 4 &&
      length(distinct(var.availability_zones)) == length(var.availability_zones) &&
      alltrue([for az in var.availability_zones : can(regex("^[a-z]{2}(-gov)?-[a-z]+-[0-9][a-z]$", az))])
    )
    error_message = "Give 2 to 4 distinct zone names such as us-east-1a."
  }
}

variable "single_nat_gateway" {
  description = "Use one NAT gateway for every AZ instead of one per AZ: cheaper, but an outage of that AZ cuts outbound traffic everywhere."
  type        = bool
  default     = false
}

variable "interface_endpoints" {
  description = "Interface VPC endpoint service names to create in the private subnets (for example ecr.api, ecr.dkr, logs, secretsmanager). Each costs an hourly fee per AZ."
  type        = list(string)
  default     = []

  validation {
    condition     = alltrue([for s in var.interface_endpoints : can(regex("^[a-z0-9][a-z0-9.-]*$", s))])
    error_message = "Endpoint names are service suffixes such as ecr.api or secretsmanager, without the com.amazonaws.<region> prefix."
  }
}

variable "logs_kms_key_arn" {
  description = "ARN of the KMS key that encrypts the flow log group (its policy must allow CloudWatch Logs)."
  type        = string

  validation {
    condition     = can(regex("^arn:aws[a-z-]*:kms:[a-z0-9-]+:[0-9]{12}:key/[0-9a-f-]+$", var.logs_kms_key_arn))
    error_message = "Must be a KMS key ARN."
  }
}

variable "flow_log_retention_days" {
  description = "Days to keep VPC flow logs."
  type        = number
  default     = 365

  validation {
    condition     = contains([1, 3, 5, 7, 14, 30, 60, 90, 120, 150, 180, 365, 400, 545, 731, 1096, 1827, 2192, 2557, 2922, 3288, 3653], var.flow_log_retention_days)
    error_message = "Must be a retention period CloudWatch Logs accepts (1, 3, 5, 7, 14, 30, 60, 90, 120, 150, 180, 365, 400, 545, 731, 1096, 1827, 2192, 2557, 2922, 3288 or 3653)."
  }
}
