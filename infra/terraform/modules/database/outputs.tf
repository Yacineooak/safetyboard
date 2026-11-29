output "address" {
  description = "Host name of the DB instance (resolves to the primary after a failover)."
  value       = aws_db_instance.this.address
}

output "port" {
  description = "PostgreSQL port."
  value       = aws_db_instance.this.port
}

output "security_group_id" {
  description = "Security group of the DB instance."
  value       = aws_security_group.this.id
}

output "master_user_secret_arn" {
  description = "Secrets Manager secret RDS manages for the master user (bootstrap and break-glass only)."
  value       = aws_db_instance.this.master_user_secret[0].secret_arn
}

output "app_url_secret_arn" {
  description = "Secret holding DATABASE_URL for safetyboard_app (filled out of band)."
  value       = aws_secretsmanager_secret.connection_url["app"].arn
}

output "owner_url_secret_arn" {
  description = "Secret holding DATABASE_OWNER_URL for safetyboard_owner (filled out of band)."
  value       = aws_secretsmanager_secret.connection_url["owner"].arn
}
