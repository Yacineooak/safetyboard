# SafetyBoard on AWS: an example environment that wires the modules together.
# Validated in CI only; this repository never runs plan or apply against an AWS account.

provider "aws" {
  region = var.region

  # A guard against applying with credentials for the wrong account.
  allowed_account_ids = length(var.allowed_account_ids) > 0 ? var.allowed_account_ids : null

  default_tags {
    tags = {
      Project     = "safetyboard"
      Environment = var.environment
      ManagedBy   = "terraform"
    }
  }
}

locals {
  name = "safetyboard-${var.environment}"

  # Tags are immutable in the registry; a value starting with sha256: is used as a digest.
  image_refs = {
    web = startswith(var.web_image, "sha256:") ? "${module.registry.repository_urls["web"]}@${var.web_image}" : "${module.registry.repository_urls["web"]}:${var.web_image}"
    api = startswith(var.api_image, "sha256:") ? "${module.registry.repository_urls["api"]}@${var.api_image}" : "${module.registry.repository_urls["api"]}:${var.api_image}"
  }

  s3_endpoint = "https://s3.${var.region}.amazonaws.com"

  # Settings the api and the worker share (the worker validates the API's configuration too).
  api_environment = merge(
    {
      NODE_ENV      = "production"
      LOG_LEVEL     = "info"
      AUTH_ISSUER   = var.oidc_issuer
      AUTH_AUDIENCE = var.oidc_audience
      # The API signs download URLs for this endpoint; browsers fetch objects from it directly.
      S3_ENDPOINT           = local.s3_endpoint
      S3_PUBLIC_ENDPOINT    = local.s3_endpoint
      S3_REGION             = var.region
      S3_FORCE_PATH_STYLE   = "false"
      S3_ATTACHMENTS_BUCKET = module.storage.attachments_bucket
      S3_EXPORTS_BUCKET     = module.storage.exports_bucket
    },
    var.oidc_jwks_url == null ? {} : { AUTH_JWKS_URL = var.oidc_jwks_url },
  )

  api_secrets = {
    DATABASE_URL = module.database.app_url_secret_arn
    REDIS_URL    = module.cache.url_secret_arn
    # Interim static keys (see the storage module); JSON keys of one secret.
    S3_ACCESS_KEY_ID     = "${aws_secretsmanager_secret.out_of_band["s3-credentials"].arn}:access_key_id::"
    S3_SECRET_ACCESS_KEY = "${aws_secretsmanager_secret.out_of_band["s3-credentials"].arn}:secret_access_key::"
  }

  # Outbound HTTPS: AWS APIs (ECR, Secrets Manager, CloudWatch Logs, S3 through the gateway
  # endpoint) and the external OIDC provider. The NAT gateways' addresses are the source.
  https_egress = {
    https = { description = "HTTPS: AWS APIs and the OIDC provider", port = 443, cidr_ipv4 = "0.0.0.0/0" }
  }

  container_health = {
    web    = ["CMD", "node", "-e", "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
    api    = ["CMD", "node", "-e", "fetch('http://127.0.0.1:4000/api/v1/health/live').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
    worker = ["CMD", "node", "-e", "fetch('http://127.0.0.1:4001/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
  }
}

# -----------------------------------------------------------------------------------------------
# Keys: one customer managed key per kind of data.
# -----------------------------------------------------------------------------------------------

locals {
  keys = {
    logs     = { description = "CloudWatch log groups (flow logs, containers, RDS, ElastiCache, WAF)", logs = true }
    database = { description = "RDS storage, snapshots and Performance Insights", logs = false }
    cache    = { description = "ElastiCache data at rest and snapshots", logs = false }
    storage  = { description = "S3 attachments and exports buckets", logs = false }
    registry = { description = "ECR images", logs = false }
    secrets  = { description = "Secrets Manager secrets", logs = false }
  }
}

module "kms" {
  source   = "../../modules/kms"
  for_each = local.keys

  alias                 = "${local.name}-${each.key}"
  description           = "SafetyBoard ${var.environment}: ${each.value.description}"
  allow_cloudwatch_logs = each.value.logs
}

# -----------------------------------------------------------------------------------------------
# Network, registry, storage, data stores
# -----------------------------------------------------------------------------------------------

module "network" {
  source = "../../modules/network"

  name                    = local.name
  cidr_block              = var.vpc_cidr
  availability_zones      = var.availability_zones
  single_nat_gateway      = var.single_nat_gateway
  interface_endpoints     = var.interface_endpoints
  logs_kms_key_arn        = module.kms["logs"].key_arn
  flow_log_retention_days = var.log_retention_days
}

module "registry" {
  source = "../../modules/registry"

  name              = local.name
  repositories      = ["web", "api"]
  kms_key_arn       = module.kms["registry"].key_arn
  enhanced_scanning = var.ecr_enhanced_scanning
}

module "storage" {
  source = "../../modules/storage"

  name        = local.name
  kms_key_arn = module.kms["storage"].key_arn
  # Until the API can use the task role for S3 (docs/infrastructure.md, follow-ups).
  create_interim_access_user = true
}

module "database" {
  source = "../../modules/database"

  name       = local.name
  vpc_id     = module.network.vpc_id
  subnet_ids = module.network.data_subnet_ids
  allowed_security_group_ids = merge(var.db_admin_security_group_ids, {
    api     = module.api.security_group_id
    worker  = module.worker.security_group_id
    migrate = module.migrate.security_group_id
  })

  instance_class        = var.db_instance_class
  allocated_storage     = var.db_allocated_storage
  max_allocated_storage = var.db_max_allocated_storage
  multi_az              = var.db_multi_az
  backup_retention_days = var.db_backup_retention_days

  kms_key_arn         = module.kms["database"].key_arn
  secrets_kms_key_arn = module.kms["secrets"].key_arn
  logs_kms_key_arn    = module.kms["logs"].key_arn
  log_retention_days  = var.log_retention_days
}

module "cache" {
  source = "../../modules/cache"

  name       = local.name
  vpc_id     = module.network.vpc_id
  subnet_ids = module.network.data_subnet_ids
  allowed_security_group_ids = {
    api    = module.api.security_group_id
    worker = module.worker.security_group_id
  }

  node_type  = var.cache_node_type
  node_count = var.cache_node_count

  kms_key_arn         = module.kms["cache"].key_arn
  secrets_kms_key_arn = module.kms["secrets"].key_arn
  logs_kms_key_arn    = module.kms["logs"].key_arn
  log_retention_days  = var.log_retention_days
}

# -----------------------------------------------------------------------------------------------
# Compute: the cluster, the public load balancer, and the services
# -----------------------------------------------------------------------------------------------

module "cluster" {
  source = "../../modules/cluster"

  name               = local.name
  logs_kms_key_arn   = module.kms["logs"].key_arn
  log_retention_days = var.log_retention_days
}

module "alb" {
  source = "../../modules/alb"

  name                         = local.name
  vpc_id                       = module.network.vpc_id
  subnet_ids                   = module.network.public_subnet_ids
  certificate_arn              = var.certificate_arn
  access_logs_bucket           = module.storage.log_bucket
  target_port                  = 3000
  target_security_group_id     = module.web.security_group_id
  waf_rate_limit_per_5_minutes = var.waf_rate_limit_per_5_minutes
  logs_kms_key_arn             = module.kms["logs"].key_arn
  log_retention_days           = var.log_retention_days
}

# The BFF: the only service behind the public load balancer. It reaches the API through
# Service Connect (http://api:4000) and the OIDC provider over HTTPS.
module "web" {
  source = "../../modules/service"

  name             = "web"
  cluster_name     = module.cluster.cluster_name
  cluster_arn      = module.cluster.cluster_arn
  vpc_id           = module.network.vpc_id
  subnet_ids       = module.network.private_subnet_ids
  image            = local.image_refs["web"]
  repository_arn   = module.registry.repository_arns["web"]
  cpu              = 512
  memory           = 1024
  cpu_architecture = var.cpu_architecture
  desired_count    = var.web_desired_count
  container_port   = 3000

  environment = {
    NODE_ENV         = "production"
    PORT             = "3000"
    HOSTNAME         = "0.0.0.0"
    APP_ORIGIN       = "https://${var.domain_name}"
    API_INTERNAL_URL = "http://api:4000"
    OIDC_ISSUER      = var.oidc_issuer
    OIDC_CLIENT_ID   = var.oidc_client_id

    # The load balancer appends the address it saw to X-Forwarded-For: the BFF passes on
    # that entry, and nothing a browser wrote before it.
    TRUSTED_PROXY_HOPS = "1"
  }
  secrets = {
    OIDC_CLIENT_SECRET = aws_secretsmanager_secret.out_of_band["oidc-client-secret"].arn
    SESSION_SECRET     = aws_secretsmanager_secret.session.arn
  }
  secrets_kms_key_arn = module.kms["secrets"].key_arn

  health_check_command = local.container_health["web"]
  # Next.js writes its image and fetch caches next to the build output.
  writable_paths = ["/tmp", "/app/apps/web/.next/cache"]

  load_balancer = {
    listener_arn      = module.alb.https_listener_arn
    security_group_id = module.alb.security_group_id
    priority          = 100
    host_headers      = [var.domain_name]
    health_check_path = "/api/health"
  }
  service_connect = { namespace_arn = module.cluster.service_connect_namespace_arn }

  egress_rules = merge(local.https_egress, {
    api = { description = "API through Service Connect", port = 4000, security_group_id = module.api.security_group_id }
  })

  logs_kms_key_arn   = module.kms["logs"].key_arn
  log_retention_days = var.log_retention_days
}

# The API: no load balancer and no public address. Service Connect publishes it as api:4000
# inside the namespace, and its security group admits the web tasks only.
module "api" {
  source = "../../modules/service"

  name             = "api"
  cluster_name     = module.cluster.cluster_name
  cluster_arn      = module.cluster.cluster_arn
  vpc_id           = module.network.vpc_id
  subnet_ids       = module.network.private_subnet_ids
  image            = local.image_refs["api"]
  repository_arn   = module.registry.repository_arns["api"]
  cpu              = 512
  memory           = 1024
  cpu_architecture = var.cpu_architecture
  desired_count    = var.api_desired_count
  container_port   = 4000

  environment = merge(local.api_environment, {
    PORT = "4000"
    # The per-IP rate limit keys on the browser address the BFF forwards in X-Forwarded-For.
    # Only the web tasks' subnets (and the local Service Connect proxy) are trusted hops.
    TRUST_PROXY = join(",", concat(["loopback"], module.network.private_subnet_cidr_blocks))
  })
  secrets             = local.api_secrets
  secrets_kms_key_arn = module.kms["secrets"].key_arn
  task_role_policy_arns = {
    storage = module.storage.app_access_policy_arn
  }

  health_check_command = local.container_health["api"]

  service_connect = {
    namespace_arn = module.cluster.service_connect_namespace_arn
    server_alias  = "api"
  }
  allowed_client_security_group_ids = { web = module.web.security_group_id }

  egress_rules = merge(local.https_egress, {
    postgres = { description = "PostgreSQL", port = 5432, security_group_id = module.database.security_group_id }
    valkey   = { description = "Valkey", port = 6379, security_group_id = module.cache.security_group_id }
  })

  logs_kms_key_arn   = module.kms["logs"].key_arn
  log_retention_days = var.log_retention_days
}

# Background jobs (BullMQ) from the API image. No inbound traffic at all.
module "worker" {
  source = "../../modules/service"

  name             = "worker"
  cluster_name     = module.cluster.cluster_name
  cluster_arn      = module.cluster.cluster_arn
  vpc_id           = module.network.vpc_id
  subnet_ids       = module.network.private_subnet_ids
  image            = local.image_refs["api"]
  repository_arn   = module.registry.repository_arns["api"]
  command          = ["node", "dist/worker.js"]
  cpu              = 256
  memory           = 512
  cpu_architecture = var.cpu_architecture
  desired_count    = var.worker_desired_count

  environment = merge(local.api_environment, {
    MAIL_FROM          = var.mail_from
    WORKER_HEALTH_PORT = "4001"
  })
  secrets = merge(local.api_secrets, {
    SMTP_URL = aws_secretsmanager_secret.out_of_band["smtp-url"].arn
  })
  secrets_kms_key_arn = module.kms["secrets"].key_arn
  task_role_policy_arns = {
    storage = module.storage.app_access_policy_arn
  }

  health_check_command = local.container_health["worker"]
  # Running jobs get time to finish after SIGTERM (BullMQ graceful close), as in compose.
  stop_timeout_seconds = 30

  egress_rules = merge(local.https_egress, {
    postgres = { description = "PostgreSQL", port = 5432, security_group_id = module.database.security_group_id }
    valkey   = { description = "Valkey", port = 6379, security_group_id = module.cache.security_group_id }
    smtp     = { description = "SMTP submission (TLS) to the mail relay", port = var.smtp_port, cidr_ipv4 = "0.0.0.0/0" }
  })

  logs_kms_key_arn   = module.kms["logs"].key_arn
  log_retention_days = var.log_retention_days
}

# Database migrations as the schema owner, run once per release with `aws ecs run-task`
# (docs/infrastructure.md). A task definition only: no service, no seed of demo data.
module "migrate" {
  source = "../../modules/service"

  name             = "migrate"
  create_service   = false
  cluster_name     = module.cluster.cluster_name
  cluster_arn      = module.cluster.cluster_arn
  vpc_id           = module.network.vpc_id
  subnet_ids       = module.network.private_subnet_ids
  image            = local.image_refs["api"]
  repository_arn   = module.registry.repository_arns["api"]
  command          = ["node", "dist/db/cli/migrate.js"]
  cpu              = 256
  memory           = 512
  cpu_architecture = var.cpu_architecture
  desired_count    = 0

  environment = { NODE_ENV = "production" }
  secrets = {
    DATABASE_OWNER_URL = module.database.owner_url_secret_arn
  }
  secrets_kms_key_arn = module.kms["secrets"].key_arn

  egress_rules = merge(local.https_egress, {
    postgres = { description = "PostgreSQL", port = 5432, security_group_id = module.database.security_group_id }
  })

  logs_kms_key_arn   = module.kms["logs"].key_arn
  log_retention_days = var.log_retention_days
}
