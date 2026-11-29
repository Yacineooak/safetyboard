output "vpc_id" {
  description = "ID of the VPC."
  value       = aws_vpc.this.id
}

output "vpc_cidr_block" {
  description = "IPv4 CIDR of the VPC."
  value       = aws_vpc.this.cidr_block
}

output "availability_zones" {
  description = "Availability zones the subnets span, in subnet order."
  value       = local.azs
}

output "public_subnet_ids" {
  description = "Public subnets (internet-facing load balancer, NAT gateways)."
  value       = aws_subnet.public[*].id
}

output "private_subnet_ids" {
  description = "Private subnets (ECS tasks)."
  value       = aws_subnet.private[*].id
}

output "private_subnet_cidr_blocks" {
  description = "CIDRs of the private subnets (the API trusts these hops in TRUST_PROXY)."
  value       = aws_subnet.private[*].cidr_block
}

output "data_subnet_ids" {
  description = "Isolated data subnets (RDS, ElastiCache), with no route out of the VPC."
  value       = aws_subnet.data[*].id
}

output "s3_prefix_list_id" {
  description = "Prefix list of the S3 gateway endpoint, for security group egress rules."
  value       = aws_vpc_endpoint.s3.prefix_list_id
}

output "nat_public_ips" {
  description = "Public addresses the tasks' outbound traffic comes from (to allowlist at the OIDC provider or SMTP relay)."
  value       = aws_eip.nat[*].public_ip
}
