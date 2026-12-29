#!/usr/bin/env bash
set +x
set -Eeuo pipefail
if [[ "${1:---plan}" != --apply ]]; then
    printf '%s\n' 'STANDBY: no AWS calls or uploads. Configure the NEW account identity, private destination bucket and external AWS CLI credentials before explicitly using --apply.'
    exit 0
fi
: "${EXPECTED_AWS_ACCOUNT_ID:?}" "${BACKUP_BUCKET:?}" "${BACKUP_DIR:?}"
[[ "$EXPECTED_AWS_ACCOUNT_ID" =~ ^[0-9]{12}$ ]] || exit 1
command -v aws >/dev/null
actual_account=$(aws sts get-caller-identity --query Account --output text)
[[ "$actual_account" = "$EXPECTED_AWS_ACCOUNT_ID" ]] || { echo 'AWS account mismatch; upload refused.' >&2; exit 1; }
aws s3api head-bucket --bucket "$BACKUP_BUCKET" --expected-bucket-owner "$EXPECTED_AWS_ACCOUNT_ID" >/dev/null
public_block=$(aws s3api get-public-access-block --bucket "$BACKUP_BUCKET" --expected-bucket-owner "$EXPECTED_AWS_ACCOUNT_ID" --query 'PublicAccessBlockConfiguration.[BlockPublicAcls,IgnorePublicAcls,BlockPublicPolicy,RestrictPublicBuckets]' --output text)
[[ "$public_block" = $'True\tTrue\tTrue\tTrue' ]] || { echo 'All four S3 Block Public Access settings are required.' >&2; exit 1; }
prefix=${BACKUP_PREFIX:-encrypted-backups}
[[ "$prefix" =~ ^[A-Za-z0-9/_-]+$ && "$prefix" != *..* ]] || exit 1
[[ "$BACKUP_DIR" != *.partial ]] || exit 1
for file in database.sql.cms environment.cms uploads.tar.cms manifest.txt SHA256SUMS; do [[ -f "$BACKUP_DIR/$file" && ! -L "$BACKUP_DIR/$file" ]] || exit 1; done
(cd "$BACKUP_DIR" && sha256sum -c SHA256SUMS >/dev/null)
snapshot=$(basename -- "$BACKUP_DIR")
[[ "$snapshot" =~ ^snapshot-[A-Za-z0-9-]+$ ]] || exit 1
for file in database.sql.cms environment.cms uploads.tar.cms SHA256SUMS manifest.txt; do
    [[ $(stat -c '%s' -- "$BACKUP_DIR/$file") -le 5000000000 ]] || { echo 'Components above 5 GB need a reviewed multipart uploader.' >&2; exit 1; }
done
for file in database.sql.cms environment.cms uploads.tar.cms SHA256SUMS manifest.txt; do
    aws s3api put-object --bucket "$BACKUP_BUCKET" --key "$prefix/$snapshot/$file" --body "$BACKUP_DIR/$file" --expected-bucket-owner "$EXPECTED_AWS_ACCOUNT_ID" --checksum-algorithm SHA256 >/dev/null
done
printf '%s\n' 'OFFSITE_COPY_SUBMITTED: verify destination inventory and restore access separately. No objects or backups were deleted.'
