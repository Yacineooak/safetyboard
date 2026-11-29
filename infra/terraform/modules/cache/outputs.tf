output "primary_endpoint_address" {
  description = "Host name of the primary node (follows failovers)."
  value       = aws_elasticache_replication_group.this.primary_endpoint_address
}

output "port" {
  description = "Port of the replication group."
  value       = aws_elasticache_replication_group.this.port
}

output "security_group_id" {
  description = "Security group of the cache nodes."
  value       = aws_security_group.this.id
}

output "url_secret_arn" {
  description = "Secret holding REDIS_URL (written by Terraform through a write-only argument)."
  value       = aws_secretsmanager_secret.url.arn
}
