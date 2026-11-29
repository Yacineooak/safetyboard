# alb

The only internet-facing entry point: a public Application Load Balancer for the web BFF, with
AWS WAF in front of it.

**Load balancer**

- HTTPS listener on 443 with the given ACM certificate and a TLS 1.3/1.2 policy
  (`ELBSecurityPolicy-TLS13-1-2-Res-2021-06` by default: forward-secret AEAD ciphers only). It
  hides the `Server` header and answers `404` to any request no listener rule matches; the
  service module adds a rule that forwards the web host name only.
- HTTP listener on 80 that only redirects to HTTPS (301).
- Invalid header fields dropped, HTTP desync mitigation in `defensive` mode, deletion
  protection, access logs to the log bucket under `alb/`.
- Idle timeout of 60 s, above the API's 25 s server-sent-events heartbeat, so live updates stay
  connected.
- The client address is appended to `X-Forwarded-For`; the BFF forwards it to the API, which
  trusts only the private subnets as proxies (`TRUST_PROXY`).
- Security group: 443 and 80 in from anywhere (IPv4); out only to the targets' security group
  on the target port.

**WAF (regional web ACL, associated with the ALB)**

| Priority | Rule                                    | Action                                                                                           |
| -------- | --------------------------------------- | ------------------------------------------------------------------------------------------------ |
| 0        | Rate limit per IP (2000 per 5 minutes)  | Block                                                                                            |
| 10       | `AWSManagedRulesAmazonIpReputationList` | Block                                                                                            |
| 15       | `AWSManagedRulesAnonymousIpList`        | Block Tor and anonymizing VPNs; `HostingProviderIPList`: count (corporate proxies run in clouds) |
| 20       | `AWSManagedRulesCommonRuleSet`          | Block, except `SizeRestrictions_BODY`: count (uploads exceed 8 KB)                               |
| 30       | `AWSManagedRulesKnownBadInputsRuleSet`  | Block (includes Log4j patterns)                                                                  |
| 40       | `AWSManagedRulesSQLiRuleSet`            | Block                                                                                            |

Blocked and counted requests are logged to an encrypted `aws-waf-logs-<name>` log group, with
the `cookie` and `authorization` headers redacted. Allowed requests are in the ALB access logs.
After a first deployment, review the counted and blocked requests (for example
`CrossSiteScripting_BODY` on attachment uploads) before tightening or relaxing rules.

| Input                          | Default                                   | Notes                         |
| ------------------------------ | ----------------------------------------- | ----------------------------- |
| `name`                         | —                                         | ALB and web ACL name          |
| `vpc_id`, `subnet_ids`         | —                                         | Public subnets, 2+ AZs        |
| `certificate_arn`              | —                                         | ACM, same region              |
| `ssl_policy`                   | `ELBSecurityPolicy-TLS13-1-2-Res-2021-06` | TLS 1.3 policies only         |
| `access_logs_bucket`           | —                                         | SSE-S3 bucket with ELB policy |
| `target_port`                  | —                                         | Web container port            |
| `target_security_group_id`     | —                                         | Only egress destination       |
| `idle_timeout_seconds`         | `60`                                      | > 25 (SSE heartbeat)          |
| `deletion_protection`          | `true`                                    |                               |
| `waf_rate_limit_per_5_minutes` | `2000`                                    | Per client IP                 |
| `logs_kms_key_arn`             | —                                         | WAF log group                 |
| `log_retention_days`           | `365`                                     |                               |

Outputs: `dns_name`, `zone_id`, `https_listener_arn`, `security_group_id`, `web_acl_arn`.
