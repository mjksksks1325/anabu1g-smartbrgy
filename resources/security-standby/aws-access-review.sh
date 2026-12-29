#!/usr/bin/env bash
set +x
set -Eeuo pipefail
if [[ "${1:---plan}" != --inspect ]]; then
    printf '%s\n' 'STANDBY: no AWS calls or account/firewall changes. Configure the NEW account ID and instance name before an explicit --inspect.'
    exit 0
fi
: "${EXPECTED_AWS_ACCOUNT_ID:?}" "${LIGHTSAIL_INSTANCE_NAME:?}"
[[ "$EXPECTED_AWS_ACCOUNT_ID" =~ ^[0-9]{12}$ && "$LIGHTSAIL_INSTANCE_NAME" =~ ^[A-Za-z0-9][A-Za-z0-9_.-]*$ ]] || exit 1
command -v aws >/dev/null
actual_account=$(aws sts get-caller-identity --query Account --output text)
[[ "$actual_account" = "$EXPECTED_AWS_ACCOUNT_ID" ]] || { echo 'AWS account mismatch; inspection refused.' >&2; exit 1; }
printf '%s\n' 'Root-account MFA enabled (not an audit of every administrator):'
aws iam get-account-summary --query SummaryMap.AccountMFAEnabled --output text
printf '%s\n' 'Lightsail public IPv4/IPv6 firewall rules:'
aws lightsail get-instance-port-states --instance-name "$LIGHTSAIL_INSTANCE_NAME" --query 'portStates[].{fromPort:fromPort,toPort:toPort,protocol:protocol,state:state,cidrs:cidrs,ipv6Cidrs:ipv6Cidrs,cidrListAliases:cidrListAliases}' --output json
printf '%s\n' 'MANUAL_REVIEW: named admins and recovery contacts; root MFA; public 80/443; restricted SSH with tested browser access; no public database access. Private-network and OS firewall policies need separate review. No rules or accounts were changed.'
