terraform {
  required_version = "~> 1.17"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.74"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.9"
    }
  }

  # This repository deploys nothing; CI runs `terraform init -backend=false` and `validate`
  # only. A real deployment keeps its state in a versioned, encrypted S3 bucket with S3-native
  # locking, for example:
  #
  # backend "s3" {
  #   bucket       = "<state-bucket>"
  #   key          = "safetyboard/example/terraform.tfstate"
  #   region       = "us-east-1"
  #   encrypt      = true
  #   kms_key_id   = "<state-kms-key-arn>"
  #   use_lockfile = true
  # }
}
