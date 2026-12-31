<?php

namespace App\Console\Commands;

use App\Notifications\SecurityReadinessAlert;
use Illuminate\Console\Attributes\Description;
use Illuminate\Console\Attributes\Signature;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Facades\Storage;
use RuntimeException;
use Symfony\Component\Console\Output\BufferedOutput;
use Throwable;

#[Signature('security:alerts {--record : Save a private summary when alerts are enabled} {--send : Queue configured SMTP alerts when both activation flags are enabled} {--json : Print redacted status}')]
#[Description('Preview security alert codes; no recording or delivery occurs by default')]
class DispatchSecurityAlerts extends Command
{
    /**
     * Execute the console command.
     */
    public function handle(): int
    {
        $enabled = (bool) config('security_operations.alerts.enabled');
        $send = (bool) $this->option('send');
        $recipients = config()->array('security_operations.alerts.recipients');
        if (($this->option('record') || $send) && ! $enabled) {
            $this->error('Alerts are in standby. No status was written and no notification was queued.');

            return self::FAILURE;
        }
        $cooldown = (int) config('security_operations.alerts.cooldown_minutes');
        if ($send && (! config('security_operations.alerts.email_enabled') || $recipients === []
            || collect($recipients)->contains(fn ($email): bool => ! is_string($email) || filter_var($email, FILTER_VALIDATE_EMAIL) === false)
            || config('mail.mailers.'.config('mail.default').'.transport') !== 'smtp'
            || filter_var(config('mail.from.address'), FILTER_VALIDATE_EMAIL) === false
            || $cooldown < 1 || $cooldown > 1440)) {
            $this->error('Configure enabled SMTP alerts, valid recipients, sender and a 1–1440 minute cooldown before delivery. No mail was queued.');

            return self::FAILURE;
        }
        $key = null;
        $dispatchAccepted = false;
        try {
            $buffer = new BufferedOutput;
            $this->runCommand('security:check', ['--production' => true, '--json' => true], $buffer);
            $readiness = json_decode($buffer->fetch(), true, 512, JSON_THROW_ON_ERROR);
            $allowed = ['application_key', 'session_encryption', 'http_only_cookies', 'same_site_cookies', 'reset_link_expiry', 'cors_origins', 'cors_credentials', 'log_storage', 'private_upload_storage', 'public_storage_link', 'public_private_files', 'database_migrations', 'privileged_account_enrollment', 'production_environment', 'debug_disabled', 'https_origin', 'secure_cookies', 'trusted_proxies', 'privileged_two_factor', 'compiled_assets', 'security_monitor_heartbeat', 'backup_verification_heartbeat', 'database_account', 'database_runtime_security'];
            $rawChecks = $readiness['checks'] ?? null;
            if (! is_array($rawChecks) || $rawChecks === []) {
                throw new RuntimeException('Invalid readiness report.');
            }
            $checks = [];
            foreach ($rawChecks as $check) {
                if (! is_array($check) || ! in_array($check['status'] ?? null, ['pass', 'fail'], true) || ! in_array($check['check'] ?? null, $allowed, true)) {
                    throw new RuntimeException('Unrecognized readiness check.');
                }
                if ($check['status'] === 'fail') {
                    $checks[] = $check['check'];
                }
            }
            sort($checks);
            $report = ['mode' => $enabled ? 'enabled' : 'standby', 'checked_at' => now()->toIso8601String(),
                'failed_checks' => $checks, 'queued' => 0, 'suppressed_by_cooldown' => false];
            if ($send && $checks !== []) {
                $key = 'security-operations-alert:'.hash('sha256', json_encode([$checks, $recipients], JSON_THROW_ON_ERROR));
                if (Cache::add($key, true, now()->addMinutes($cooldown))) {
                    foreach ($recipients as $recipient) {
                        Notification::route('mail', $recipient)->notify(new SecurityReadinessAlert($checks));
                        $dispatchAccepted = true;
                        $report['queued']++;
                    }
                } else {
                    $report['suppressed_by_cooldown'] = true;
                    $key = null;
                }
            }
            if ($this->option('record') && ! Storage::disk('local')->put('security-status/alerts.json', json_encode($report, JSON_THROW_ON_ERROR), ['visibility' => 'private'])) {
                throw new RuntimeException('Private status could not be saved.');
            }
            $this->line(json_encode($report, JSON_PRETTY_PRINT | JSON_THROW_ON_ERROR));
        } catch (Throwable) {
            if ($key !== null && ! $dispatchAccepted) {
                try {
                    Cache::forget($key);
                } catch (Throwable) {
                    // Preserve the failing status without exposing cache connection details.
                }
            }
            $this->error('Alert processing failed. Review private service health; sensitive exception details are not printed.');

            return self::FAILURE;
        }

        return self::SUCCESS;
    }
}
