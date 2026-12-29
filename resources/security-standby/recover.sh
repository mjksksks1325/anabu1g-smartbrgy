#!/usr/bin/env bash
set +x
set -Eeuo pipefail
umask 077

mode=${1:---plan}
if [[ "$mode" != --verify && "$mode" != --extract ]]; then
    printf '%s\n' 'STANDBY: no restore performed. On a recovery workstation, configure BACKUP_DIR, BACKUP_RECIPIENT_CERT and RECOVERY_PRIVATE_KEY. Use --verify, or --extract with a NEW private RESTORE_DIR outside the application. SQL is never imported automatically.'
    exit 0
fi
: "${BACKUP_DIR:?}" "${BACKUP_RECIPIENT_CERT:?}" "${RECOVERY_PRIVATE_KEY:?}" "${PROJECT_DIR:?}"
for tool in openssl sha256sum realpath stat tar; do command -v "$tool" >/dev/null; done
backup=$(realpath -e -- "$BACKUP_DIR")
project=$(realpath -e -- "$PROJECT_DIR")
[[ "$(realpath -e -- "$RECOVERY_PRIVATE_KEY")/" != "$project/"* ]] || { echo 'Keep the recovery private key outside the web application.' >&2; exit 1; }
[[ "$(stat -c '%a' -- "$RECOVERY_PRIVATE_KEY")" = 600 || "$(stat -c '%a' -- "$RECOVERY_PRIVATE_KEY")" = 400 ]] || { echo 'Recovery key must be owner-only readable.' >&2; exit 1; }
for component in database.sql.cms environment.cms uploads.tar.cms SHA256SUMS; do
    [[ -f "$backup/$component" && ! -L "$backup/$component" ]] || exit 1
done
# Enforce expected filenames instead of accepting arbitrary paths from a checksum list.
[[ $(wc -l < "$backup/SHA256SUMS") -eq 3 ]] || exit 1
grep -Eq '^[a-f0-9]{64} [ *]database\.sql\.cms$' "$backup/SHA256SUMS"
grep -Eq '^[a-f0-9]{64} [ *]environment\.cms$' "$backup/SHA256SUMS"
grep -Eq '^[a-f0-9]{64} [ *]uploads\.tar\.cms$' "$backup/SHA256SUMS"
(cd "$backup" && sha256sum -c SHA256SUMS >/dev/null)
read -r -s -p 'Recovery-key passphrase (not logged): ' recovery_passphrase
printf '\n'
trap 'unset recovery_passphrase' EXIT
decrypt() {
    openssl cms -decrypt -binary -inform DER -recip "$BACKUP_RECIPIENT_CERT" -inkey "$RECOVERY_PRIVATE_KEY" -passin stdin -in "$1" <<< "$recovery_passphrase"
}
decrypt "$backup/database.sql.cms" >/dev/null
decrypt "$backup/environment.cms" >/dev/null
decrypt "$backup/uploads.tar.cms" | tar -tf - >/dev/null
if [[ "$mode" = --extract ]]; then
    : "${RESTORE_DIR:?}" "${PROJECT_DIR:?}"
    project=$(realpath -e -- "$PROJECT_DIR")
    restore=$(realpath -m -- "$RESTORE_DIR")
    [[ "$restore" = /* && "$restore" != / && "$restore/" != "$project/"* && "$restore/" != "$backup/"* && ! -e "$restore" ]] || { echo 'Choose a NEW private restore directory outside the application and backup.' >&2; exit 1; }
    mkdir -m 0700 -- "$restore"
    decrypt "$backup/database.sql.cms" > "$restore/database.sql"
    decrypt "$backup/environment.cms" > "$restore/environment.env"
    decrypt "$backup/uploads.tar.cms" > "$restore/uploads.tar"
    printf '%s\n' 'EXTRACTED_PRIVATE_COMPONENTS: no SQL import, archive unpacking, deployment or live writes performed. Restore only into a separately created isolated environment.'
else
    printf '%s\n' 'BACKUP_VERIFIED: checksums, decryption and archive listing passed. This is not a database restore drill or proof of backup origin.'
fi
