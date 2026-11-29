variable "name" {
  description = "Name of the service and of its container (for example web, api, worker, migrate)."
  type        = string

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{0,18}[a-z0-9]$", var.name))
    error_message = "The name must be 2-20 lowercase letters, digits or hyphens, starting with a letter."
  }
}

variable "cluster_name" {
  description = "Name of the ECS cluster; prefixes the roles, log group and security group."
  type        = string
}

variable "cluster_arn" {
  description = "ARN of the ECS cluster."
  type        = string
}

variable "create_service" {
  description = "Create an ECS service. false keeps only the task definition, roles, logs and security group, for one-off tasks started with run-task (database migrations)."
  type        = bool
  default     = true
}

variable "vpc_id" {
  description = "VPC of the task security group and the target group."
  type        = string
}

variable "subnet_ids" {
  description = "Private subnets for the tasks (no public IPs are assigned)."
  type        = list(string)

  validation {
    condition     = length(var.subnet_ids) >= 1
    error_message = "Give at least one subnet; use two or more AZs for services."
  }
}

variable "image" {
  description = "Image reference: repository URL plus an immutable tag (repo:tag) or a digest (repo@sha256:...)."
  type        = string

  validation {
    condition     = can(regex("^[a-z0-9.-]+(:[0-9]+)?/[a-z0-9._/-]+(:[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}|@sha256:[0-9a-f]{64})$", var.image))
    error_message = "Use registry/repository:tag or registry/repository@sha256:<digest>."
  }
}

variable "repository_arn" {
  description = "ECR repository the image comes from; the execution role may pull from it only."
  type        = string

  validation {
    condition     = can(regex("^arn:aws[a-z-]*:ecr:[a-z0-9-]+:[0-9]{12}:repository/.+$", var.repository_arn))
    error_message = "Must be an ECR repository ARN."
  }
}

variable "command" {
  description = "Command overriding the image's CMD (for example [\"node\", \"dist/worker.js\"]); null keeps the image's."
  type        = list(string)
  default     = null
}

variable "user" {
  description = "User the container runs as. The images already switch to the unprivileged node user; this pins it."
  type        = string
  default     = "node"

  validation {
    condition     = !contains(["root", "0", "0:0"], var.user)
    error_message = "Containers must not run as root."
  }
}

variable "cpu" {
  description = "Task CPU units (256 = 0.25 vCPU). The Service Connect proxy shares them."
  type        = number
  default     = 512

  validation {
    condition     = contains([256, 512, 1024, 2048, 4096, 8192, 16384], var.cpu)
    error_message = "Fargate CPU is 256, 512, 1024, 2048, 4096, 8192 or 16384 units."
  }
}

variable "memory" {
  description = "Task memory in MiB; must be a combination Fargate allows for the CPU value."
  type        = number
  default     = 1024

  validation {
    condition     = var.memory >= 512 && var.memory <= 122880 && var.memory % 512 == 0
    error_message = "Fargate memory is 512 MiB to 120 GiB, in steps Fargate allows for the CPU (multiples of 512 MiB here)."
  }
}

variable "cpu_architecture" {
  description = "CPU architecture of the image: X86_64, or ARM64 (Graviton, about 20% cheaper per vCPU-hour, needs arm64 images)."
  type        = string
  default     = "X86_64"

  validation {
    condition     = contains(["X86_64", "ARM64"], var.cpu_architecture)
    error_message = "Must be X86_64 or ARM64."
  }
}

variable "desired_count" {
  description = "Number of tasks; two or more spread across AZs for availability."
  type        = number
  default     = 2

  validation {
    condition     = var.desired_count >= 0 && floor(var.desired_count) == var.desired_count
    error_message = "Must be a whole number, 0 or more."
  }
}

variable "container_port" {
  description = "Port the container listens on; null for a service without inbound traffic (worker)."
  type        = number
  default     = null

  validation {
    condition     = var.container_port == null ? true : (var.container_port >= 1024 && var.container_port <= 65535)
    error_message = "An unprivileged container listens on a port from 1024 to 65535."
  }
}

variable "environment" {
  description = "Plain environment variables. Never secrets: those go in var.secrets."
  type        = map(string)
  default     = {}
}

variable "secrets" {
  description = "Environment variables read from Secrets Manager at task start: name => secret ARN, optionally with a JSON key (arn:...:key::)."
  type        = map(string)
  default     = {}

  validation {
    condition     = alltrue([for arn in values(var.secrets) : can(regex("^arn:aws[a-z-]*:secretsmanager:[a-z0-9-]+:[0-9]{12}:secret:[A-Za-z0-9/_+=.@-]+(:[A-Za-z0-9_-]*:[A-Za-z0-9_-]*:[A-Za-z0-9_-]*)?$", arn))])
    error_message = "Each secret must be a Secrets Manager secret ARN, optionally followed by :json-key:version-stage:version-id."
  }
}

variable "secrets_kms_key_arn" {
  description = "KMS key that encrypts the secrets; the execution role may decrypt with it through Secrets Manager only. Required when var.secrets is not empty."
  type        = string
  default     = null

  validation {
    condition     = length(var.secrets) == 0 || can(regex("^arn:aws[a-z-]*:kms:[a-z0-9-]+:[0-9]{12}:key/[0-9a-f-]+$", var.secrets_kms_key_arn))
    error_message = "Give the KMS key ARN of the secrets whenever var.secrets is set."
  }
}

variable "task_role_policy_arns" {
  description = "Managed policies for the task role (the app's own AWS permissions), keyed by a static label."
  type        = map(string)
  default     = {}
}

variable "health_check_command" {
  description = "Container health check command (CMD form); ECS ignores the Dockerfile HEALTHCHECK. null disables it."
  type        = list(string)
  default     = null
}

variable "stop_timeout_seconds" {
  description = "Seconds between SIGTERM and SIGKILL when a task stops."
  type        = number
  default     = 30

  validation {
    condition     = var.stop_timeout_seconds >= 2 && var.stop_timeout_seconds <= 120
    error_message = "Fargate allows 2 to 120 seconds."
  }
}

variable "writable_paths" {
  description = "Paths that stay writable on the read-only root filesystem (ephemeral task storage), such as /tmp."
  type        = list(string)
  default     = ["/tmp"]

  validation {
    condition     = alltrue([for p in var.writable_paths : startswith(p, "/") && p != "/"])
    error_message = "Use absolute paths other than /."
  }
}

variable "load_balancer" {
  description = "Attach the service to a load balancer listener: forward the given host names to it. null for no load balancer."
  type = object({
    listener_arn      = string
    security_group_id = string
    priority          = number
    host_headers      = list(string)
    health_check_path = string
  })
  default = null

  validation {
    condition     = var.load_balancer == null || var.container_port != null
    error_message = "A load balancer needs container_port."
  }
}

variable "service_connect" {
  description = "Join ECS Service Connect: namespace_arn, and server_alias to publish this service under that name (null for a client only)."
  type = object({
    namespace_arn = string
    server_alias  = optional(string)
  })
  default = null

  validation {
    condition     = try(var.service_connect.server_alias, null) == null || var.container_port != null
    error_message = "Publishing a Service Connect endpoint needs container_port."
  }
}

variable "allowed_client_security_group_ids" {
  description = "Security groups allowed to reach container_port directly (Service Connect clients), keyed by a static label."
  type        = map(string)
  default     = {}
}

variable "egress_rules" {
  description = "Allowed outbound TCP destinations, keyed by a static label: a port plus exactly one of cidr_ipv4, security_group_id or prefix_list_id."
  type = map(object({
    description       = string
    port              = number
    cidr_ipv4         = optional(string)
    security_group_id = optional(string)
    prefix_list_id    = optional(string)
  }))
  default = {}

  validation {
    condition = alltrue([for r in values(var.egress_rules) : length(compact([
      r.cidr_ipv4 == null ? "" : "cidr",
      r.security_group_id == null ? "" : "sg",
      r.prefix_list_id == null ? "" : "pl",
    ])) == 1])
    error_message = "Each egress rule needs exactly one of cidr_ipv4, security_group_id or prefix_list_id."
  }
}

variable "logs_kms_key_arn" {
  description = "KMS key for the service's log group (its policy must allow CloudWatch Logs)."
  type        = string

  validation {
    condition     = can(regex("^arn:aws[a-z-]*:kms:[a-z0-9-]+:[0-9]{12}:key/[0-9a-f-]+$", var.logs_kms_key_arn))
    error_message = "Must be a KMS key ARN."
  }
}

variable "log_retention_days" {
  description = "Days to keep the container logs."
  type        = number
  default     = 365

  validation {
    condition     = contains([1, 3, 5, 7, 14, 30, 60, 90, 120, 150, 180, 365, 400, 545, 731, 1096, 1827, 2192, 2557, 2922, 3288, 3653], var.log_retention_days)
    error_message = "Must be a retention period CloudWatch Logs accepts."
  }
}
