# storage

The two private buckets the app uses, a log bucket, and the IAM policy for the app's access.

| Bucket                         | Holds                                  | Encryption    | Lifecycle                               |
| ------------------------------ | -------------------------------------- | ------------- | --------------------------------------- |
| `<name>-attachments-<account>` | incident attachments                   | SSE-KMS (CMK) | old versions kept 30 days               |
| `<name>-exports-<account>`     | CSV exports                            | SSE-KMS (CMK) | objects expire after 1 day (as locally) |
| `<name>-logs-<account>`        | ALB access logs, S3 server access logs | SSE-S3        | expire after `log_retention_days`       |

Every bucket: ACLs disabled (`BucketOwnerEnforced`), all public access blocked, versioning on,
requests without TLS denied, unfinished multipart uploads aborted after a day. The app buckets
also log their access to the log bucket and reject uploads that name another KMS key; S3
Bucket Keys keep the KMS request count low.

Browsers never get bucket access: the API signs short-lived GET URLs (5 minutes for
attachments, 15 for exports by default) on the regional endpoint. A presigned request is
authorized as the signer, which is why the access policy includes `kms:Decrypt` on the bucket
key (limited to calls made through S3).

The log bucket uses SSE-S3 because ALB access logs and S3 server access logs cannot be
delivered to an SSE-KMS bucket (an accepted risk, see
[docs/infrastructure.md](../../../../docs/infrastructure.md#accepted-risks)).

**Interim static credentials.** The API builds its S3 client from `S3_ACCESS_KEY_ID` and
`S3_SECRET_ACCESS_KEY` (required settings today), so it cannot use the ECS task role yet. With
`create_interim_access_user = true`, this module creates an IAM user in a group that holds only
the app access policy, without console access and without an access key: the key is created out
of band and stored in the S3 credentials secret, so it never enters Terraform state. The
follow-up is an app change that falls back to the SDK's default credential chain when the keys
are unset; then set the flag to `false` and delete the key. The task roles already carry the
same policy.

| Input                                  | Default | Notes                               |
| -------------------------------------- | ------- | ----------------------------------- |
| `name`                                 | —       | Prefix; bucket names add account ID |
| `kms_key_arn`                          | —       | App buckets                         |
| `attachment_noncurrent_retention_days` | `30`    |                                     |
| `log_retention_days`                   | `365`   |                                     |
| `create_interim_access_user`           | `false` | See above                           |

Outputs: `attachments_bucket`, `exports_bucket`, `log_bucket`, `app_access_policy_arn`,
`interim_access_user_name`.
