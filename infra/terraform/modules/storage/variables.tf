variable "name" {
  description = "Name prefix of the buckets and IAM resources (for example safetyboard-example). Bucket names add the account ID."
  type        = string

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{1,30}[a-z0-9]$", var.name))
    error_message = "The name must be 3-32 lowercase letters, digits or hyphens, starting with a letter."
  }
}

variable "kms_key_arn" {
  description = "KMS key that encrypts the attachments and exports buckets."
  type        = string

  validation {
    condition     = can(regex("^arn:aws[a-z-]*:kms:[a-z0-9-]+:[0-9]{12}:key/[0-9a-f-]+$", var.kms_key_arn))
    error_message = "Must be a KMS key ARN."
  }
}

variable "attachment_noncurrent_retention_days" {
  description = "Days a deleted or overwritten attachment version stays recoverable."
  type        = number
  default     = 30

  validation {
    condition     = var.attachment_noncurrent_retention_days >= 1
    error_message = "Keep noncurrent versions for at least one day."
  }
}

variable "log_retention_days" {
  description = "Days to keep ALB and S3 access logs in the log bucket."
  type        = number
  default     = 365

  validation {
    condition     = var.log_retention_days >= 1
    error_message = "Keep logs for at least one day."
  }
}

variable "create_interim_access_user" {
  description = "Create the interim IAM user whose access key the API uses for S3 until it can use the ECS task role. Its key is created out of band."
  type        = bool
  default     = false
}
