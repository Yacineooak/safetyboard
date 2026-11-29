output "attachments_bucket" {
  description = "Name of the attachments bucket (S3_ATTACHMENTS_BUCKET)."
  value       = aws_s3_bucket.app["attachments"].id
}

output "exports_bucket" {
  description = "Name of the exports bucket (S3_EXPORTS_BUCKET)."
  value       = aws_s3_bucket.app["exports"].id
}

output "log_bucket" {
  description = "Name of the access-log bucket (ALB logs under alb/, S3 server access logs under s3/)."
  value       = aws_s3_bucket.logs.id
}

output "app_access_policy_arn" {
  description = "Managed policy for the api and worker task roles (and the interim user)."
  value       = aws_iam_policy.app_access.arn
}

output "interim_access_user_name" {
  description = "Interim IAM user to create an access key for, or null when disabled."
  value       = var.create_interim_access_user ? aws_iam_user.interim_access[0].name : null
}
