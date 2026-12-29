# Pre-launch security review and fixes

Date: 2026-12-28. Scope: this Laravel project, localhost, dummy records, and all available local Git refs. No production deployment or push was performed.

Local hardening is implemented and tested. This report is not production sign-off: the hosting, storage, enrollment and operational checks below remain required.

## Findings and fixes

| Finding | Result |
| --- | --- |
| Old authenticated sessions survived password resets | Fixed. Successful login records Laravel's password fingerprint separately for the staff and resident guards. Every web request checks both guards. A changed or missing fingerprint revokes that guard, rotates the session ID/CSRF token and records a security audit. A different valid account in the same browser is preserved. Legacy sessions require a fresh login. |
| Import-only personnel could avoid privileged 2FA enrollment | Fixed. Resident import and voter create/update/import permissions now require confirmed 2FA. Existing privileged export, identity editing, review, certificate and restricted-case requirements remain. This is not a claim that every read-only or resident account is required to use 2FA. |
| Queued application-review email retained plaintext private remarks | Fixed. The notification implements `ShouldBeEncrypted`. A real database-queue payload test verifies that the recipient and remarks are encrypted and recoverable for delivery. A separate restartable migration converts legacy pending/failed review commands without executing mail, changing attempts/delays or deleting evidence. Two local pending review jobs were converted and verified; there were no failed jobs. No queue worker was running during conversion. |
| Application details/email and household addresses duplicated plaintext resident information | Fixed for those fields. A new migration converts existing rows without changing their IDs/timestamps and is restartable. Authorized search decrypts in chunks of 200, then applies matching IDs to normal database pagination. Status/purok filters, address/email/contact/name search, imports and review/approval remain covered by tests. No plaintext search-copy columns were introduced. |
| Database exception logging could copy SQL and bound personal information | Fixed for new query/PDO exception handling. Default raw reporting is suppressed; the log retains a reference, exception class, SQLSTATE, route name and internal user ID. Historical logs still need the deployment retention review. |
| Outdated dependencies had published advisories | Updated only Carbon 3.16.1 → 3.17.0 and PKI Framework 1.6.4 → 1.6.5. Current Composer and npm audits report zero advisories. This result is time-dependent. |
| Local application used a MySQL root connection | Changed to a dedicated localhost account with privileges limited to this project's schema and no global administrative privileges. Connection and grants were verified before the ignored `.env` was changed. Schema administration remains available for local migrations; production should separate migration and runtime accounts. Credentials are not included in this report or Git. |
| Setup scripts unconditionally regenerated APP_KEY | Fixed. Composer setup/create-project hooks now call `security:initialize-key`. It retains any existing key, initializes a missing local key only for a new/empty database, and refuses automatic production replacement or generation over existing tables. Losing the correct key can make encrypted resident data unrecoverable; tests use isolated environment files and never regenerate the real local key. |
| Seven legacy document attachments remained directly accessible in public storage | Fixed locally. An unauthenticated HEAD request confirmed HTTP 200 before the change. `security:privatize-attachments` defaults to a read-only inventory; applying it verified private copies by checksum, updated seven database references and removed the seven public originals only after preservation. The old URL now returns 403. Orphans/conflicts/idempotence/authenticated access are tested. Attachment responses use authorized downloads with no-store/nosniff rather than rendering arbitrary legacy content inline. Apache also has a deny rule; other web servers need their corresponding deployment policy. |

## Coverage of the requested toolkit

| # | Control | Implemented or verified; limits |
| --- | --- | --- |
| 1 | Proper authentication | Separate staff/resident guards, active-account checks, privileged 2FA, trusted-device controls, server authorization and session revocation. |
| 2 | Hide API keys | Server credentials stay in ignored environment configuration; cabinet APIs require a device token whose database representation is hashed. No credential values were printed in the review. |
| 3 | Secure database | Private-field encryption, encrypted queued notes/sessions, encrypted local backups and schema-scoped local credentials. Searchable resident identity and storage encryption remain an explicit deployment concern below. |
| 4 | Enforce HTTPS | Production redirects safe HTTP requests to the configured canonical HTTPS origin, rejects insecure writes, and requires a valid HTTPS `APP_URL`. The HTTP `/up` health endpoint is retained. Local HTTP development remains available. Actual TLS termination and exact trusted proxies must be configured at hosting. |
| 5 | Hash passwords | Existing Laravel hashed password cast and shared password validation policy retained and tested. Passwords are not reversibly encrypted. |
| 6 | Server-side validation | Existing Form Requests/controller validation and server-controlled actor/role fields retained; unauthorized and forged-field cases remain in the suite. |
| 7 | XSS protection | Blade output escaping and existing JavaScript escaping tests retained. The current CSP still allows inline scripts/eval for the existing workspace/Livewire implementation; tightening it needs a frontend refactor. |
| 8 | Log/monitor suspicious activity | Added private JSON security logs for failed login, denied access, throttling, CSRF rejection and sensitive-file probes. No body, email, password, token, raw IP or query string is stored. Client addresses are pseudonymized with a keyed hash. Duplicate client/route/action events are sampled once per minute. `security:activity` reports aggregate counts and a threshold exit status. Operator scheduling/alert routing remains manual. |
| 9 | Lock down admin routes | Existing personnel gates, per-module permissions, confidential-case policies and supervisor confirmation retained and regression-tested. |
| 10 | Parameterized queries | Existing Eloquent/bound input queries retained. Encrypted search passes database-generated integer IDs back to the query builder. Dynamic sort/administrative fields remain server controlled. |
| 11 | Environment variables | Added a read-only, redacted `security:check` command. It checks keys, session settings, reset expiry, CORS, private storage, migrations and production-specific prerequisites without displaying secret values. Setup also preserves existing encryption keys through `security:initialize-key`; the real local environment was verified unchanged when this command ran. |
| 12 | Rate limiting | Existing login/registration/OTP/resident-request limits retained. Added an aggregate 60/minute login limit per IP, private search at 60/minute per staff account, and exports at 10/minute per staff account. Normal account-specific login limit remains 5/minute per email/IP pair. |
| 13 | Restrict CORS | Device API paths use an explicit browser-origin allowlist, empty by default, without cross-origin credentials. Native devices still require authentication; CORS does not authenticate non-browser clients. |
| 14 | Security headers | CSP, nosniff, framing, referrer and permissions policies retained. HSTS applies only to production HTTPS. Production CSP no longer permits a stale Vite development origin. See the CSP limitation above. |
| 15 | Secure session cookies | Production forces Secure and encrypted session payloads even if environment flags say otherwise. HTTP-only/SameSite protections remain. Local HTTP uses non-Secure cookies deliberately. |
| 16 | CSRF protection | Laravel web CSRF protection retained; a test outside the framework testing bypass proves missing tokens are rejected and valid tokens work. Stateless cabinet APIs use device authentication. |
| 17 | Expiring reset links | Existing 60-minute broker expiry retained; added an expired-token test proving the password is unchanged. |
| 18 | Restrict uploads | Existing server MIME/extension/size/image processing controls, private resident/certificate/evidence storage, download authorization and related tests retained. |
| 19 | Prices/payments | Certificate fees remain server-defined; existing tests verify forged browser amounts cannot set the issued fee. Payment-gateway/webhook checks are not applicable to the current pay-at-barangay flow. |
| 20 | Disable production debug | Production configuration forces `app.debug=false`. The local development environment remains separate. |
| 21 | Update vulnerable dependencies | Two targeted patch updates applied, current audits clean. Composer/npm audits and weekly update checks are configured in CI/Dependabot. |
| 22 | Remove unused packages | Chisel, Tinker and PsySH moved out of production packages into development dependencies. Redundant direct Linux-native package declarations removed; build tools retain their own platform dependencies. Local development packages remain installed. |
| 23 | Exposed files | Seven legacy public attachments were found and privatized; an unauthenticated HEAD probe changed from 200 to 403. Preflight now also detects private upload-directory contents in public storage and passes after remediation. Ten separate probes for `.env`, Git metadata, Composer/PHPUnit files, logs, a private backup and vendor metadata returned 403/404, without printing response bodies. Hosting must use `public/` as the document root. |
| 24 | Git-history secrets | Checksum-verified Gitleaks 8.30.1 scanned all available local refs. Three matches were reviewed as dummy test/documentation examples, represented by two exact immutable-commit fingerprints in `.gitleaksignore`; no whole directories are exempted. A separate in-memory comparison found no current APP_KEY/database/mail secret in Git objects. CI now fetches full history and runs the pinned scanner with redaction. |
| 25 | Revoke compromised keys | No real compromised credential was confirmed, so application encryption keys were not blindly regenerated. A genuine exposure requires scoped rotation and an encryption-data recovery/migration plan. |
| 26 | Thorough review | Source review, isolated in-memory reproductions, existing/new regression tests, dependency audits, history scan and local HTTP probes completed. Hosting/infrastructure verification is not covered by a local source review. |
| 27 | Test protections | PHP suite: 1,535 passed, 2 skipped, 10,941 assertions. JavaScript: 261 passed. Pint, PHPStan, production asset build, Composer validation and a production dependency-install dry run passed. An encrypted SQL backup was restored into a temporary MySQL database using an account restricted to that database, migrated forward and checked: six core table counts matched and 1,331 encrypted values decrypted successfully. The temporary database/account were removed; the live database was not restored over. The GitHub workflow itself has not been run remotely. |
| 28 | Findings/fixes report | This file records changes, evidence, operational effects and unresolved launch work. |

## Before real resident data or production launch

1. **Protect the remaining searchable data and storage.** Resident names, birth dates and other operational identity fields still exist in plaintext at the application layer. Current MySQL automatic tablespace, redo and undo encryption settings were OFF at inspection. Windows volume encryption could not be verified because the BitLocker query returned access denied. An administrator must verify/configure encrypted storage, backups and separate key custody. Storage encryption does not hide data from an authorized SQL connection or encrypt a logical SQL dump; retain encrypted backups and database access restrictions, and review the threat model for the remaining searchable fields.
2. **Finish production TLS and configuration.** Set the canonical HTTPS `APP_URL`, configure the actual certificate/edge and exact `TRUSTED_PROXIES`, build assets and exclude `public/hot`, then check browser login/2FA, cookie flags, uploads and cabinet traffic on that environment. Wrong proxy settings can cause redirects or rejected requests. Do not switch an HTTP-only local environment into production merely to make a preflight report pass.
3. **Complete privileged 2FA enrollment.** The local production-profile check still reports accounts needing setup. Confirm the barangay's designated restricted-case handlers before changing the existing explicit-VAWC-assignment policy.
4. **Verify production database grants and recovery.** The new local account retains schema DDL permissions so local migrations work. Use a narrower runtime account and a separately managed migration account in production. The local isolated restore passed; repeat the restore exercise using the actual production backup destination and recovery credentials. Recovery of encrypted data requires the original key, including key material outside the same machine/backup.
5. **Review retention and ownership.** Historical logs, failed-job exception text, other queued notification types, exported spreadsheets and file uploads may contain personal information outside the newly encrypted columns. Choose retention, protected backup destinations, access controls, monitoring cadence and an incident-response owner. Pause/restart production queue workers as part of deployment when applying the legacy review-payload migration. Nothing in this work deletes historical audit evidence or sends queued mail.
6. **Plan stricter CSP and search scaling.** A nonce/strict CSP needs replacement of existing inline handlers/eval-dependent behavior. Encrypted application/address searches scan authorized candidates in bounded chunks, so representative-volume performance testing remains needed. These areas should be revised together with their user flows, rather than enabling a policy that breaks the workspace.

## Using the local toolkit

```powershell
php artisan security:check
php artisan security:check --production --json
php artisan security:activity --minutes=60 --fail-on=20 --json
php artisan security:activity --minutes=5 --fail-on=20 --record-status --json
php artisan security:verify-backups --record-status --json
php artisan security:database --json
php artisan security:privatize-attachments --json
composer audit --locked
npm audit --package-lock-only
php artisan test --compact
```

`security:check --production` is read-only. On this local machine it deliberately reports unmet production prerequisites; it does not change environment settings or make the site production-ready. Security activity counts are sampled events, not an exact count of all attempts. No external alert messages or production changes were sent.

## Operational follow-up on 2026-12-28

- Final full local workspace suite: 1,573 passed, 2 skipped, 11,048 assertions. The 50 focused security tests, Pint and PHPStan passed. Fresh Composer/npm audits and the staged secret scan returned zero findings. A live local HEAD request to the staff login returned HTTP 200 with `X-Content-Type-Options: nosniff`. These results cover local behavior; infrastructure checks below remain open.
- Registered activity monitoring every five minutes and encrypted backup verification hourly, with overlap prevention. They write aggregate status under the private disk's `security-status/` directory. Production checks reject missing, failed, future-dated, malformed or stale heartbeats (15 minutes for activity, two hours for backup verification). These are scheduler definitions, not a running Windows task or hosting cron configuration. Configure the host to invoke Laravel's scheduler before relying on unattended checks. No existing purge tasks or mail workers were started during this follow-up. The monitoring status is local; an incident owner and externally routed alerts still require configuration.
- `security:verify-backups` inspects the newest SQL backup and requires its matching encrypted environment and private-files archive. It authenticates all three ciphertexts, checks file freshness (48 hours by default), compares the backed-up application key with the running key, checks the SQL dump marker and lists the TAR structure through standard input with output suppressed. It never executes SQL, extracts private files, prints secrets, creates backups, or deletes old evidence. It refuses incomplete/tampered/stale sets instead of silently choosing an older set. File modification time is a freshness signal, not proof that the underlying data was backed up at that instant.
- Actual verification of the existing local complete backup set passed. The first run exposed the default 128 MiB CLI memory limit; the verifier now releases decrypted components between checks, calculates a bounded memory allowance (at most 512 MiB for this command), and restores the original limit afterward. Oversized sets fail for separate streaming-tool review. Web-request memory settings are unchanged. The existing isolated MySQL restore exercise remains the restore evidence; this read-only verification is not another restore drill, off-site backup, or independent key escrow.
- `security:database` reads actual MySQL/MariaDB grants and the active connection's TLS cipher, without modifying accounts or server settings and without printing raw grants/credentials. Global privileges, grant delegation, other schemas, unknown grants and roles requiring review fail closed. Local inspection passed schema isolation and local transport; the local migration-capable account intentionally fails the DML-only production profile. The production preflight now checks actual MySQL runtime restrictions instead of relying only on a non-root username. Production needs a separate SELECT/INSERT/UPDATE/DELETE runtime account and a controlled migration account.
- MySQL/MariaDB certificate verification is explicitly enabled in PDO options, with `MYSQL_ATTR_SSL_CA` documented in the environment example. The local connection was verified afterward. A real remote database's CA, certificate identity and firewall still need verification on that deployment; a reported TLS cipher alone does not establish those facts. Production preflight also rejects wildcard proxy trust, including all-address IPv4/IPv6 CIDRs.
- The current local production-profile report has seven unmet checks: three privileged accounts need confirmed 2FA enrollment; environment, debug, HTTP origin and cookie settings are intentionally local; development assets are active; and the local DB account retains migration privileges. Do not alter the development environment simply to turn these green. These checks are CLI release diagnostics, not an automatic deployment block unless the release workflow enforces their exit code.
- Remaining infrastructure work still requires the selected hosting/domain and administrator-controlled storage/backup setup: actual TLS termination, exact proxy IPs, storage encryption, separate recovery-key custody, protected off-machine backups, production restore testing and monitoring ownership. Searchable resident identity remains plaintext at the application layer. No APP_KEY rotation, identity-field migration, OS disk encryption, global MySQL configuration change, production deployment or external notification was performed.

Reference: [Laravel 13 task scheduling](https://laravel.com/php/docs/13.x/scheduling), [MySQL 8 encrypted connections](https://dev.mysql.com/doc/refman/8.0/en/using-encrypted-connections.html).

## Release audit recheck on 2026-12-29

The first GitHub run for `5389fcc2` passed the application CI checks but stopped at Composer audit: six newly reported advisories affected four locked packages, including a critical Livewire advisory. The Lightsail server had only fetched the release; its live code, dependencies and database had not been updated. Deployment was paused instead of ignoring the advisories.

The targeted fix keeps the installed major versions and changes only these six packages, with no added or removed packages:

| Package | Previous lock | Patched lock |
| --- | --- | --- |
| livewire/livewire | 4.4.13 | 4.4.14 |
| egulias/email-validator | 4.0.4 | 4.0.7 |
| league/commonmark | 2.11.1 | 2.12.0 |
| nette/utils | 4.1.6 | 4.1.7 |
| doctrine/lexer | 3.0.1 | 3.0.3 |
| symfony/polyfill-intl-idn | 1.42.0 | 1.43.0 |

The Lexer and IDN polyfill updates are required by the patched email validator. Composer's minimal-change dry run succeeded before installation. Post-update Composer validation, production PHP platform requirements and locked dependency audit passed, with zero current advisories. The focused authentication/settings/session/registration run passed 119 tests with two existing registration skips. No application source, database schema, environment credentials or encryption keys were changed by this dependency patch.

The complete local `composer ci:check` subsequently passed: formatter and PHPStan were clean, with 1,573 tests passed, two existing skips and 11,048 assertions. The production dependency-install dry run succeeded without actually removing local development packages. The npm lock audit and staged secret scan also returned zero findings. Deployment still requires a successful GitHub run for the corrected release and the production migration/verification steps.

The operator also confirmed a completed Lightsail snapshot and a separate encrypted SQL/environment/upload backup under `/home/ubuntu/anabu-backups/20261229-112927/`. All three stored-file checksums and authenticated decryption checks passed, the backed-up environment key matched the running key, and `anabu-queue.service` was active afterward. This confirms backup-file integrity and key compatibility; an isolated production restore exercise and off-machine key/backup custody remain separate requirements. No live migration or code deployment has occurred at this stage.

Advisory references: [Livewire](https://github.com/livewire/livewire/security/advisories/GHSA-cj62-77f8-5j8p), [email validator](https://github.com/egulias/EmailValidator/security/advisories/GHSA-gqww-hx7q-rvqm), [CommonMark](https://github.com/thephpleague/commonmark/security/advisories/GHSA-5gh6-chcf-gvwv), [Nette Utils](https://github.com/nette/utils/security/advisories/GHSA-hccp-p4jh-xqp3). Audit results are time-dependent; successful tests do not replace a fresh dependency audit before deployment.

## Confirmed production rollout, 2026-12-29

The operator deployed `ddb83d42` to Lightsail after a completed snapshot and verified encrypted SQL/environment/upload backups. GitHub CI, dependency audits and the full-history secret scan passed for that release. The production asset build and all three encryption migrations completed. Four legacy attachments were confirmed in private storage, with no remaining public references or missing private files.

The dedicated `anabu1g_app@localhost` account was restricted to SELECT/INSERT/UPDATE/DELETE on the exact escaped schema grant; its password and APP_KEY were retained. Normal runtime operations use this account; future schema migrations require separately controlled migration access. The queue runs as www-data. The existing root-owned scheduler file runs once a minute as www-data, and cron is active/enabled. No duplicate scheduler was installed.

After resolving privileged-account enrollment, the operator's production check reported `failed=0`. Independent public HTTPS requests confirmed HTTP 200 for the portal and staff login, HSTS, nosniff and Secure/HttpOnly/SameSite=Lax cookies. This is not an authenticated workflow or complete infrastructure audit. Off-machine recovery custody, an isolated production restore exercise and remaining plaintext identity fields remain explicit work items.

## Standby preparation for the future barangay-owned hosting account

Requested scope: prepare all five follow-up items without activating them on the current personal-account instance. Work is isolated on `codex/standby-security-toolkit`; do not treat these templates as already deployed or their activation gates as satisfied.

| Item | Prepared artifact | Activation/review gate |
| --- | --- | --- |
| 1. Backup/recovery | `backup.sh`, `recover.sh`, `offsite-copy.sh` | New owner, public recovery certificate, off-server encrypted private key, dedicated backup DB credentials, protected destination, consistent cutover window and isolated restore drill. |
| 2. AWS access/firewall | `aws-access-review.sh` | Explicit expected new account ID, named admins/root MFA, actual instance, both IP firewall families and tested SSH fallback. The script is read-only. |
| 3. Server updates | `host-review.sh` | Refresh package metadata, inspect/simulate, review PHP/MySQL compatibility, take backups and approve the maintenance/reboot window. No script installs packages or reboots. |
| 4. Alerts | `security:alerts`, encrypted queued notification and disabled scheduler filter | Explicit activation flags, designated recipients and verified SMTP delivery. Preview is the default; no real email was sent during preparation. The private JSON feed is available for future dashboard integration; a dashboard UI is not included. |
| 5. Resident-data review | `security:privacy-inventory` | Read-only metadata by default, optional bounded ciphertext verification, official retention decisions and a tested search-compatible migration plan before changing identity fields. No records, IDs or audit evidence are converted or deleted. |

Safe local preparation commands:

```powershell
php artisan security:prepare-migration --json
php artisan security:prepare-migration --write --json
php artisan security:privacy-inventory --json
php artisan security:alerts --json
```

`--write` exports scripts plus an empty configuration example and manifest under the private disk's `security-standby/` directory. It refuses existing exports and public/symlinked destinations. Exporting is not activation. Every exported script defaults to a standby message; AWS calls, backup creation, extraction and host inspection require explicit flags. There are no hardcoded personal-account credentials, bucket, instance, domain or account ID.

### Backup preparation details and limits

- On a trusted recovery workstation, provision an encrypted RSA recovery private key (3072 bits or stronger) and its public X.509 certificate using OpenSSL. Keep the private key and passphrase outside the web application and off the hosting instance; only the public certificate belongs on the backup host. Losing that private key prevents recovery of these archives. The application's existing APP_KEY is preserved inside the encrypted environment component; do not regenerate it during migration.
- The Ubuntu backup script uses streaming OpenSSL CMS AES-256-GCM with RSA-OAEP/SHA-256 key transport. It pipes SQL and TAR bytes directly to encryption, rather than writing plaintext intermediates or buffering entire backups in PHP. The MySQL defaults file must be owner-only readable and outside the application. Supply dedicated credentials sufficient for the selected routines/events/triggers dump options; do not expand the web runtime account to silence dump errors.
- Consistent cutover backups explicitly require file-based maintenance mode and the known queue service to be inactive. The script does not stop/restart the site or queue itself. Configure that window and resume procedure before scheduling it; no backup timer or retention deletion was activated. Backup output must be outside the application, and incomplete sets retain a `.partial` suffix. Existing backup/status/toolkit folders and stale public development links are excluded from the upload archive to avoid recursion.
- The optional S3 copy first checks the configured AWS account, expected bucket owner and all four public-access blocks. Each object PUT includes the expected owner and a checksum. Only the fixed encrypted components and non-sensitive manifest/checksums are uploaded. No bucket or IAM user is created, credentials are supplied by the operator's external AWS CLI configuration, and no objects are deleted. Components above 5 GB require a separately reviewed multipart uploader. Destination restore permissions, retention/immutability and read-back verification remain activation requirements.
- Recovery verification checks exact checksum filenames, CMS decryption and TAR readability. It never prints the environment, resident filenames or decrypted contents. Explicit extraction requires a new private directory outside the application/backup, writes SQL/environment/TAR components only, and never imports SQL, unpacks TAR or modifies a live database. Restore the components into an independently created isolated environment, using credentials restricted to that test target, before approving cutover. Set new DB/mail/AWS credentials rather than blindly reusing the recovered old-host environment; preserve the effective application encryption key.
- CMS archives are a separate portable format from the existing Laravel `.enc` snapshots. `security:verify-backups` still checks those legacy snapshots and its current live schedule is unchanged. Do not replace that operational verification flow merely by creating a CMS archive: assign off-host verification ownership/cadence and complete the corresponding monitoring handoff before relying on unattended CMS backups. Decryption/checksums establish file consistency, not independent proof of backup origin; use a trusted, access-controlled backup source.

### Alert and privacy preparation details

Both `SECURITY_ALERTS_ENABLED` and `SECURITY_ALERT_EMAIL_ENABLED` default to false; recipients default to empty. Preview does not write files or queue jobs. `--record`/`--send` refuse activation while disabled, and delivery rejects missing recipients or non-SMTP transports. Activated messages contain only whitelisted readiness check codes, use encrypted queue payloads, and have a configurable cooldown. No historical raw logs, resident details, tokens or credentials are copied into alerts. SMTP acceptance, actual delivery, incident ownership and notification escalation must be tested before enabling the scheduled dispatcher.

Privacy inventory covers declared model casts and a reviewed set of plaintext fields. Its optional `--verify-storage` reads encrypted columns in chunks and reports authentication failures by count only, without automatic repair. Names, birth dates and other search-bound fields remain plaintext. Review data minimization, duplicated snapshots, export permissions and approved retention together with filtering/sorting/age calculations/imports before implementing further encryption. No automatic deletion or resident-number rewrite is part of this standby work.

Reference for the portable archive implementation: [OpenSSL CMS streaming/encryption options](https://docs.openssl.org/3.0/man1/openssl-cms/).

Standby validation: `composer ci:check` passed with 1,595 tests passed, two existing skips and 11,137 assertions; Pint and PHPStan passed. The 28 focused tests include safe defaults, disabled outbound delivery, private export/no overwrite, account/public-bucket refusal, encrypted queue payloads and privacy non-mutation. A real OpenSSL round trip over dummy SQL/environment/upload fixtures verified the portable encryption, private extraction and refusal of a truncated archive even after recomputing its file checksum. No real AWS request, SMTP delivery, host upgrade, reboot or live backup/restore was executed. Fresh Composer/npm lock audits returned zero advisories/vulnerabilities. The prepared private export contains five shell scripts, one empty configuration example and a standby manifest; the local privacy inventory covers eight declared models and prints no resident values. Activation and isolated production restore acceptance remain pending the new hosting account.

## Local operational effects and recovery

- Existing sessions without a password fingerprint require a new login. Password resets revoke old sessions; validated password changes preserve the current session while invalidating old password proofs and remember tokens.
- Newly covered importer/voter-editor accounts must complete 2FA. Exports/searches can return 429 when their quota is exceeded.
- Local MySQL is using the new project-only account from the ignored `.env`. A database viewer reading that file may need to reconnect. Root credentials for other local work were not rotated.
- A Vite `public/hot` marker was archived privately after a failing development-asset check and a successful build; built stylesheet responses were verified with HTTP 200. A running development server later recreated the marker, and the final check verified that the login page's current development scripts, CSS and fonts also return HTTP 200. Starting `npm run dev` can create this marker; exclude it from production deployments.
- Seven legacy attachment files are preserved under the private disk's `legacy-public-attachments/` prefix. Old public links stop working; staff use the authenticated download route. Include these private files and the updated database references in recovery backups. Run the attachment command with `--apply` only as an intentional file migration, preferably during maintenance.
- The new migration was applied locally after a verified encrypted SQL backup. Additional encrypted environment backups were created before changing the database account. They are under ignored `storage/app/private/security-backups/`; no plaintext SQL backup or secret values were committed.
- A final post-hardening snapshot also preserves the updated SQL database, private upload/archive directories and current environment as separate encrypted backups (`after-prelaunch-20261228-044216.*`). Encryption round trips and the private-files TAR structure were verified without creating plaintext backup files. Store the required recovery key separately before relying on these backups outside this local machine.
- The code checkpoint is `checkpoint/pre-launch-security-20261228` (03a229e8), with work on `codex/pre-launch-security-toolkit`. **Do not restore only the old code after applying the new encryption migration.** Recovery requires a matching database rollback or verified backup restore, the matching code, retained encryption keys and a maintenance window. Coordinate this before reverting.
