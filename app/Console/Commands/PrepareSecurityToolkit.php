<?php

namespace App\Console\Commands;

use Illuminate\Console\Attributes\Description;
use Illuminate\Console\Attributes\Signature;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\Storage;
use RuntimeException;
use Throwable;

#[Signature('security:prepare-migration {--write : Export inactive portable scripts into private local storage} {--json : Print a redacted preparation manifest}')]
#[Description('Prepare security operations without changing hosting, keys, records, schedules or sending alerts')]
class PrepareSecurityToolkit extends Command
{
    /**
     * Execute the console command.
     */
    public function handle(): int
    {
        $files = ['backup.sh', 'recover.sh', 'offsite-copy.sh', 'aws-access-review.sh', 'host-review.sh', 'configuration.example.env'];
        $report = [
            'mode' => 'standby', 'activated' => false, 'files_written' => 0,
            'items' => [
                'backup_recovery' => 'Opt-in CMS encrypted backup and isolated extraction scripts; recovery private key stays off the web server.',
                'aws_access_firewall' => 'Account MFA, named admins, SSH source restrictions and both IP firewall families require owner review.',
                'server_updates' => 'Read-only Ubuntu inventory and package-upgrade simulation; no automatic upgrades or reboot.',
                'alerts' => 'Preview available; outbound email and scheduled alert dispatch remain disabled by default.',
                'resident_privacy' => 'Redacted field inventory and optional ciphertext checks; no data conversion or retention deletion.',
            ],
            'activation_required' => ['new hosting owner and domain', 'recovery certificate and off-server private key custody', 'protected backup destination and restore drill', 'alert owner and verified mail delivery', 'approved retention and plaintext-field migration plan'],
        ];
        if ($this->option('write')) {
            try {
                $disk = Storage::disk('local');
                $root = realpath($disk->path('')) ?: $disk->path('');
                $public = rtrim(str_replace('\\', '/', public_path()), '/').'/';
                if (config('filesystems.disks.local.driver') !== 'local' || str_starts_with(strtolower(rtrim(str_replace('\\', '/', $root), '/').'/'), strtolower($public))) {
                    throw new RuntimeException('A private local disk is required.');
                }
                if (is_link($disk->path('security-standby'))) {
                    throw new RuntimeException('A symlinked export directory is not supported.');
                }
                foreach ([...$files, 'manifest.json'] as $file) {
                    if ($disk->exists('security-standby/'.$file)) {
                        throw new RuntimeException('An existing toolkit must not be overwritten.');
                    }
                }
                foreach ($files as $file) {
                    $contents = file_get_contents(resource_path('security-standby/'.$file));
                    if ($contents === false || ! $disk->put('security-standby/'.$file, $contents, ['visibility' => 'private'])) {
                        throw new RuntimeException('Toolkit could not be written.');
                    }
                    chmod($disk->path('security-standby/'.$file), str_ends_with($file, '.sh') ? 0700 : 0600);
                    $report['files_written']++;
                }
                if (! $disk->put('security-standby/manifest.json', json_encode($report, JSON_PRETTY_PRINT | JSON_THROW_ON_ERROR), ['visibility' => 'private'])) {
                    throw new RuntimeException('Manifest could not be written.');
                }
            } catch (Throwable) {
                $this->error('Toolkit export stopped. Check private storage and existing exports; nothing was activated or overwritten.');

                return self::FAILURE;
            }
        }
        $this->line(json_encode($report, JSON_PRETTY_PRINT | JSON_THROW_ON_ERROR));

        return self::SUCCESS;
    }
}
