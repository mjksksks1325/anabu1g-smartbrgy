#!/usr/bin/env bash
set +x
set -Eeuo pipefail
umask 077

if [[ "${1:---plan}" != "--apply" ]]; then
    printf '%s\n' 'STANDBY: no backup created. Configure PROJECT_DIR, BACKUP_ROOT, BACKUP_RECIPIENT_CERT, DB_DEFAULTS_FILE and DB_NAME, then explicitly use --apply during maintenance with the queue stopped.'
    exit 0
fi
for tool in realpath stat mysqldump tar openssl sha256sum systemctl; do command -v "$tool" >/dev/null; done
: "${PROJECT_DIR:?}" "${BACKUP_ROOT:?}" "${BACKUP_RECIPIENT_CERT:?}" "${DB_DEFAULTS_FILE:?}" "${DB_NAME:?}"
[[ "$DB_NAME" =~ ^[A-Za-z0-9_]+$ ]] || { echo 'Unsupported database name.' >&2; exit 1; }
project=$(realpath -e -- "$PROJECT_DIR")
root=$(realpath -m -- "$BACKUP_ROOT")
[[ "$root" = /* && "$root" != / && "$root/" != "$project/"* ]] || { echo 'Backup directory must be outside the application.' >&2; exit 1; }
[[ -f "$project/storage/framework/down" ]] || { echo 'Maintenance mode is required; this script does not change site availability.' >&2; exit 1; }
queue_state=$(systemctl is-active "${QUEUE_SERVICE:-anabu-queue.service}" || true)
[[ "$queue_state" = inactive ]] || { echo 'Confirm the known queue service is stopped before backing up.' >&2; exit 1; }
[[ -f "$DB_DEFAULTS_FILE" && ! -L "$DB_DEFAULTS_FILE" && -r "$BACKUP_RECIPIENT_CERT" ]] || exit 1
[[ "$(realpath -e -- "$DB_DEFAULTS_FILE")/" != "$project/"* ]] || { echo 'Keep backup database credentials outside the web application.' >&2; exit 1; }
if grep -q 'PRIVATE KEY' "$BACKUP_RECIPIENT_CERT"; then echo 'Only a public recovery certificate belongs on the backup server.' >&2; exit 1; fi
defaults_mode=$(stat -c '%a' -- "$DB_DEFAULTS_FILE")
[[ "$defaults_mode" = 600 || "$defaults_mode" = 400 ]] || { echo 'Database defaults file must be owner-only readable.' >&2; exit 1; }
openssl x509 -in "$BACKUP_RECIPIENT_CERT" -noout -checkend 0 >/dev/null
[[ -f "$project/.env" ]] || { echo 'Preserve the effective APP_KEY and runtime configuration before backup.' >&2; exit 1; }
mkdir -p -- "$root"
[[ "$(realpath -e -- "$root")/" != "$project/"* ]] || exit 1
snapshot=$(mktemp -d "$root/snapshot-$(date -u +%Y%m%d-%H%M%S)-XXXXXX.partial")
encrypt() {
    openssl cms -encrypt -aes-256-gcm -binary -stream -outform DER -recip "$BACKUP_RECIPIENT_CERT" -keyopt rsa_padding_mode:oaep -keyopt rsa_oaep_md:sha256
}

# No database passwords are put in arguments, output, manifests or shell history.
mysqldump --defaults-extra-file="$DB_DEFAULTS_FILE" --single-transaction --no-tablespaces --set-gtid-purged=OFF --routines --events --triggers "$DB_NAME" | encrypt > "$snapshot/database.sql.cms"
encrypt < "$project/.env" > "$snapshot/environment.cms"
tar -C "$project" --exclude=storage/app/private/security-backups --exclude=storage/app/private/security-standby --exclude=storage/app/private/security-status --exclude=public/storage --exclude=public/hot -cf - storage/app public | encrypt > "$snapshot/uploads.tar.cms"
(
    cd "$snapshot"
    sha256sum database.sql.cms environment.cms uploads.tar.cms > SHA256SUMS
    printf '%s\n' 'format=openssl-cms-aes-256-gcm' "created_utc=$(date -u +%Y-%m-%dT%H:%M:%SZ)" > manifest.txt
    git -C "$project" rev-parse HEAD >> manifest.txt
    openssl x509 -in "$BACKUP_RECIPIENT_CERT" -noout -fingerprint -sha256 >> manifest.txt
)
destination=${snapshot%.partial}
mv -- "$snapshot" "$destination"
printf '%s\n' 'BACKUP_CREATED: encrypted components and checksums saved; verify on the recovery workstation. No automatic upload, retention deletion or restore was performed.'
