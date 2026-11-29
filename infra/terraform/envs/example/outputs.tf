output "alb_dns_name" {
  description = "Point domain_name here (Route 53 alias or CNAME)."
  value       = module.alb.dns_name
}

output "alb_zone_id" {
  description = "Hosted zone of the load balancer, for a Route 53 alias record."
  value       = module.alb.zone_id
}

output "app_url" {
  description = "Where the app is served once DNS points at the load balancer."
  value       = "https://${var.domain_name}"
}

output "repository_urls" {
  description = "ECR repositories to push the web and api images to."
  value       = module.registry.repository_urls
}

output "nat_public_ips" {
  description = "Source addresses of the tasks' outbound traffic (to allowlist at the OIDC provider or mail relay)."
  value       = module.network.nat_public_ips
}

output "database_address" {
  description = "RDS host name for the bootstrap SQL and the connection URLs."
  value       = module.database.address
}

output "database_master_user_secret_arn" {
  description = "RDS-managed secret of the master user (bootstrap and break-glass only)."
  value       = module.database.master_user_secret_arn
}

output "secrets_to_fill" {
  description = "Secrets created empty; store their values out of band before the services start (docs/infrastructure.md)."
  value = {
    DATABASE_URL       = module.database.app_url_secret_arn
    DATABASE_OWNER_URL = module.database.owner_url_secret_arn
    OIDC_CLIENT_SECRET = aws_secretsmanager_secret.out_of_band["oidc-client-secret"].arn
    SMTP_URL           = aws_secretsmanager_secret.out_of_band["smtp-url"].arn
    S3_CREDENTIALS     = aws_secretsmanager_secret.out_of_band["s3-credentials"].arn
  }
}

output "interim_storage_user" {
  description = "IAM user to create the interim S3 access key for (stored in the S3_CREDENTIALS secret)."
  value       = module.storage.interim_access_user_name
}

output "migrate_task" {
  description = "What `aws ecs run-task` needs to run the database migrations."
  value = {
    cluster         = module.cluster.cluster_name
    task_definition = module.migrate.task_definition_arn
    subnets         = module.network.private_subnet_ids
    security_group  = module.migrate.security_group_id
  }
}
