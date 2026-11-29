# TFLint configuration for every directory under infra/terraform (run with --recursive and
# --config pointing at this file). The AWS ruleset checks provider-specific values (instance
# types, invalid names); deep checking would need AWS credentials and stays off.

config {
  # Also lint the local modules through the example's module calls, with its values.
  call_module_type = "local"
}

plugin "terraform" {
  enabled = true
  preset  = "all"
}

plugin "aws" {
  enabled = true
  version = "0.50.0"
  source  = "github.com/terraform-linters/tflint-ruleset-aws"
}
