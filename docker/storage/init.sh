#!/bin/sh
# Creates SafetyBoard's private buckets on the S3-compatible store. Idempotent: it runs on
# every `docker compose up`. Uses only the S3 API, so it works with any compatible store.
set -eu

# Custom endpoints need path-style addressing (http://storage:9000/<bucket>).
aws configure set default.s3.addressing_style path

for bucket in "$S3_ATTACHMENTS_BUCKET" "$S3_EXPORTS_BUCKET"; do
  if aws s3api head-bucket --bucket "$bucket" 2>/dev/null; then
    echo "bucket $bucket: already exists"
  else
    aws s3api create-bucket --bucket "$bucket" >/dev/null
    echo "bucket $bucket: created"
  fi
done

# CSV exports are delivered through short-lived presigned URLs; keep the objects one day.
aws s3api put-bucket-lifecycle-configuration \
  --bucket "$S3_EXPORTS_BUCKET" \
  --lifecycle-configuration '{"Rules":[{"ID":"expire-exports","Status":"Enabled","Filter":{"Prefix":""},"Expiration":{"Days":1}}]}'
echo "bucket $S3_EXPORTS_BUCKET: objects expire after 1 day"
