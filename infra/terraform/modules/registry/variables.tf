variable "name" {
  description = "Namespace of the repositories (repositories are named <name>/<repository>)."
  type        = string

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{1,30}[a-z0-9]$", var.name))
    error_message = "The name must be 3-32 lowercase letters, digits or hyphens, starting with a letter."
  }
}

variable "repositories" {
  description = "Repositories to create. The api image also runs the worker and the migrate task."
  type        = list(string)
  default     = ["web", "api"]

  validation {
    condition     = length(var.repositories) > 0 && alltrue([for r in var.repositories : can(regex("^[a-z0-9][a-z0-9._-]*$", r))])
    error_message = "Repository names are lowercase letters, digits, ., _ or -."
  }
}

variable "kms_key_arn" {
  description = "KMS key that encrypts the images."
  type        = string

  validation {
    condition     = can(regex("^arn:aws[a-z-]*:kms:[a-z0-9-]+:[0-9]{12}:key/[0-9a-f-]+$", var.kms_key_arn))
    error_message = "Must be a KMS key ARN."
  }
}

variable "images_to_keep" {
  description = "Images kept per repository (older ones expire); also the rollback depth."
  type        = number
  default     = 30

  validation {
    condition     = var.images_to_keep >= 5 && var.images_to_keep <= 1000
    error_message = "Keep 5 to 1000 images."
  }
}

variable "enhanced_scanning" {
  description = "Switch the registry to Amazon Inspector enhanced scanning with continuous rescans (charged per image). Registry-wide setting."
  type        = bool
  default     = false
}
