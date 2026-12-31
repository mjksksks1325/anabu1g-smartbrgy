#!/usr/bin/env bash
set +x
set -Eeuo pipefail
if [[ "${1:---plan}" != --inspect && "${1:---plan}" != --simulate ]]; then
    printf '%s\n' 'STANDBY: no package, firewall, service or reboot changes. Use --inspect for a read-only Ubuntu inventory, or --simulate for apt-get upgrade simulation after the operator refreshes package metadata.'
    exit 0
fi
[[ "$(uname -s)" = Linux ]] || { echo 'This host review targets Ubuntu/Linux.' >&2; exit 1; }
printf 'Kernel: '; uname -r
if command -v lsb_release >/dev/null; then lsb_release -ds; fi
printf 'Reboot required: '; if [[ -f /var/run/reboot-required ]]; then echo yes; else echo no; fi
df -h /
free -h
printf '%s\n' 'Pending upgrades (local package metadata may be stale):'
apt list --upgradable 2>/dev/null
printf '%s\n' 'Manual gates: review PHP/MySQL compatibility, backup/restore, both IP firewall families, SSH source restrictions with browser-SSH fallback, AWS MFA/named admins and a maintenance window. Do not disable current SSH access before testing the replacement.'
if [[ "$1" = --simulate ]]; then
    apt-get -s upgrade
fi
printf '%s\n' 'REVIEW_ONLY: no packages installed, services restarted or reboot requested.'
