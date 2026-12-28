<?php

namespace App\Console\Commands;

use App\Models\User;
use FilesystemIterator;
use Illuminate\Console\Attributes\Description;
use Illuminate\Console\Attributes\Signature;
use Illuminate\Console\Command;
use Illuminate\Encryption\Encrypter;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Facades\Vite;
use RecursiveDirectoryIterator;
use RecursiveIteratorIterator;
use Throwable;

#[Signature('security:check {--production : Check production requirements as well} {--json : Print redacted JSON only}')]
#[Description('Read-only pre-launch checks; never prints environment secrets or changes the application')]
class SecurityCheck extends Command
{
    /**
     * Execute the console command.
     */
    public function handle(): int
    {
        $production = $this->option('production') || app()->isProduction();
        $checks = [];
        $check = function (string $name, bool $passed, string $detail) use (&$checks): void {
            $checks[] = ['check' => $name, 'status' => $passed ? 'pass' : 'fail', 'detail' => $detail];
        };
        try {
            $keyValid = Encrypter::supported(app('encrypter')->getKey(), (string) config('app.cipher'));
        } catch (Throwable) {
            $keyValid = false;
        }
        $check('application_key', $keyValid, 'A supported application encryption key is configured; its value is never shown.');
        $check('session_encryption', (bool) config('session.encrypt'), 'Session payload encryption must be enabled.');
        $check('http_only_cookies', (bool) config('session.http_only'), 'Session cookies must be HTTP-only.');
        $check('same_site_cookies', in_array(config('session.same_site'), ['lax', 'strict'], true), 'Session cookies use SameSite Lax or Strict.');
        $check('reset_link_expiry', (int) config('auth.passwords.users.expire') > 0 && (int) config('auth.passwords.users.expire') <= 60, 'Password reset links expire within 60 minutes.');
        $origins = config()->array('cors.allowed_origins', []);
        $check('cors_origins', ! in_array('*', $origins, true) && config()->array('cors.allowed_origins_patterns', []) === [], 'Browser origins are explicitly listed; no wildcard origins or patterns.');
        $check('cors_credentials', ! config('cors.supports_credentials'), 'The device API does not enable cross-origin browser credentials.');
        $check('log_storage', is_dir(storage_path('logs')) && is_writable(storage_path('logs')), 'Private log storage must be writable by the application.');
        $configuredRoot = (string) config('filesystems.disks.local.root');
        $localRoot = str_replace('\\', '/', realpath($configuredRoot) ?: $configuredRoot);
        $publicRoot = rtrim(str_replace('\\', '/', public_path()), '/').'/';
        $check('private_upload_storage', ! str_starts_with(strtolower(rtrim($localRoot, '/').'/'), strtolower($publicRoot)), 'Private uploads must stay outside the document root.');
        $publicStorage = realpath(public_path('storage'));
        $check('public_storage_link', $publicStorage === false || $publicStorage === realpath(storage_path('app/public')), 'The public storage link may expose only the public disk.');
        $exposed = $this->publicPrivateFiles();
        $check('public_private_files', $exposed === 0, $exposed.' potentially private files or repository directories found in public storage.');

        try {
            $ran = Schema::hasTable('migrations') ? DB::table('migrations')->pluck('migration')->all() : [];
            $files = array_map(fn (string $file): string => pathinfo($file, PATHINFO_FILENAME), glob(database_path('migrations/*.php')) ?: []);
            $pending = count(array_diff($files, $ran));
            $check('database_migrations', $pending === 0, $pending.' pending database migrations.');
            if ($production) {
                $missingTwoFactor = User::query()->where('is_active', true)->whereNull('resident_id')->whereIn('role', ['admin', 'captain', 'staff'])
                    ->get()->filter(fn (User $user): bool => $user->requiresTwoFactorAuthentication() && ! $user->hasConfirmedTwoFactor())->count();
                $check('privileged_account_enrollment', $missingTwoFactor === 0, $missingTwoFactor.' privileged accounts still need confirmed two-factor setup.');
            }
        } catch (Throwable) {
            $check('database_migrations', false, 'Database status could not be verified; details are not printed because they may contain credentials.');
        }
        if ($production) {
            $url = (string) config('app.url');
            $host = parse_url($url, PHP_URL_HOST);
            $check('production_environment', app()->isProduction(), 'The deployed application must use APP_ENV=production.');
            $check('debug_disabled', ! config('app.debug'), 'Production debug mode must be disabled.');
            $check('https_origin', filter_var($url, FILTER_VALIDATE_URL) !== false && parse_url($url, PHP_URL_SCHEME) === 'https' && ! in_array($host, ['localhost', '127.0.0.1', '::1'], true), 'APP_URL must identify the canonical public HTTPS origin.');
            $check('secure_cookies', (bool) config('session.secure'), 'Production session cookies must be HTTPS-only.');
            $proxies = config('trustedproxy.proxies');
            $proxyList = is_array($proxies) ? $proxies : explode(',', (string) $proxies);
            $check('trusted_proxies', array_intersect(array_map('trim', $proxyList), ['*', '**', '0.0.0.0/0', '::/0']) === [], 'Trust only actual proxy IPs/CIDRs; wildcard trust needs a separately enforced network boundary.');
            $check('privileged_two_factor', (bool) config('access.privileged_two_factor'), 'Privileged personnel must use two-factor authentication.');
            $check('compiled_assets', ! Vite::isRunningHot() && is_file(public_path('build/manifest.json')), 'Build production assets and exclude the development hot file.');
            $check('security_monitor_heartbeat', $this->healthyStatus('security-status/activity.json', 15), 'A healthy security monitor run is required within the last 15 minutes. Configure the hosting scheduler and an incident owner.');
            $check('backup_verification_heartbeat', $this->healthyStatus('security-status/backups.json', 120), 'A successful encrypted backup verification is required within the last two hours; restore testing and separate key custody still require review.');
            $connection = config('database.default');
            if (in_array($connection, ['mysql', 'mariadb', 'pgsql'], true)) {
                $username = strtolower((string) config('database.connections.'.$connection.'.username'));
                $check('database_account', ! in_array($username, ['', 'root', 'postgres'], true), 'Use a dedicated application database account with reviewed grants.');
                if (in_array(DB::connection()->getDriverName(), ['mysql', 'mariadb'], true)) {
                    $check('database_runtime_security', $this->callSilent('security:database', ['--production' => true, '--json' => true]) === self::SUCCESS, 'The actual MySQL connection must be local or encrypted and the runtime account limited to this schema and DML privileges.');
                }
            }
        }
        $failed = count(array_filter($checks, fn (array $entry): bool => $entry['status'] === 'fail'));
        $report = [
            'profile' => $production ? 'production' : 'local', 'failed' => $failed, 'checks' => $checks,
            'manual_checks' => [
                'Verify TLS at the hosting edge, exact trusted proxies and browser HTTPS behavior on the real deployment.',
                'Verify database or volume encryption, encrypted backups, separate key custody and an actual restore exercise. Searchable resident identity remains plaintext at the application layer.',
                'Review database grants and access to logs, exports, backups and private files.',
                'Run current dependency audits and a full-history secret scan; rotate any confirmed compromised credentials with a data recovery plan.',
                'Arrange scheduled security activity monitoring and an incident response owner; this command does not certify launch readiness.',
            ],
        ];
        if ($this->option('json')) {
            $this->line(json_encode($report, JSON_PRETTY_PRINT | JSON_THROW_ON_ERROR));
        } else {
            $this->table(['Check', 'Status', 'Detail'], array_map(fn (array $entry): array => array_values($entry), $checks));
            $this->line($failed.' automatic checks failed. Manual deployment checks remain in the JSON report.');
        }

        return $failed === 0 ? self::SUCCESS : self::FAILURE;
    }

    private function healthyStatus(string $path, int $minutes): bool
    {
        try {
            $status = json_decode(Storage::disk('local')->get($path) ?? '', true, 512, JSON_THROW_ON_ERROR);
            $date = $status['checked_at'] ?? null;
            if (($status['healthy'] ?? null) !== true || ! is_string($date) || strlen($date) > 64) {
                return false;
            }
            $time = new \DateTimeImmutable($date);

            return $time->getTimestamp() >= now()->subMinutes($minutes)->getTimestamp()
                && $time->getTimestamp() <= now()->getTimestamp();
        } catch (Throwable) {
            return false;
        }
    }

    private function publicPrivateFiles(): int
    {
        $found = 0;
        foreach ([public_path(), storage_path('app/public')] as $directory) {
            if (! is_dir($directory)) {
                continue;
            }
            foreach (['.git', '.env', 'composer.json', 'composer.lock', 'phpunit.xml'] as $name) {
                if (file_exists($directory.'/'.$name)) {
                    $found++;
                }
            }
            foreach (new RecursiveIteratorIterator(new RecursiveDirectoryIterator($directory, FilesystemIterator::SKIP_DOTS)) as $file) {
                if (! $file->isFile() || $file->isLink()) {
                    continue;
                }
                $relative = str_replace('\\', '/', substr($file->getPathname(), strlen(rtrim($directory, '/\\')) + 1));
                $privateUpload = false;
                foreach (['document-request-attachments', 'resident-photos', 'certificate-photos', 'incident-attachments', 'security-backups'] as $prefix) {
                    $privateUpload = $privateUpload || str_starts_with($relative, $prefix.'/');
                }
                if ($privateUpload || preg_match('/(?:^\.env(?:\.|$)|\.(?:sql|sqlite|sqlite3|log|bak|pem|key)$)/i', $file->getFilename()) === 1
                    || (strtolower($file->getExtension()) === 'php' && $file->getRealPath() !== realpath(public_path('index.php')))) {
                    $found++;
                }
            }
        }

        return $found;
    }
}
