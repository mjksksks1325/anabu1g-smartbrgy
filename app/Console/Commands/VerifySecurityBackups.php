<?php

namespace App\Console\Commands;

use Dotenv\Dotenv;
use Illuminate\Console\Attributes\Description;
use Illuminate\Console\Attributes\Signature;
use Illuminate\Console\Command;
use Illuminate\Filesystem\FilesystemAdapter;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\Process;
use Illuminate\Support\Facades\Storage;
use RuntimeException;
use Throwable;

#[Signature('security:verify-backups {--max-age=48 : Maximum backup age in hours} {--record-status : Save a private verification heartbeat} {--json : Print a redacted report}')]
#[Description('Authenticate the newest encrypted SQL, environment and private-file backup set without restoring or extracting it')]
class VerifySecurityBackups extends Command
{
    /**
     * Execute the console command.
     */
    public function handle(): int
    {
        $maxAge = filter_var($this->option('max-age'), FILTER_VALIDATE_INT);
        if ($maxAge === false || $maxAge < 1 || $maxAge > 720) {
            $this->error('Use a backup age between 1 and 720 hours.');

            return self::FAILURE;
        }
        $checks = ['complete_set' => false, 'recent_files' => false, 'authenticated_encryption' => false,
            'sql_dump' => false, 'environment_key_matches' => false, 'private_archive_readable' => false];
        $originalMemoryLimit = ini_get('memory_limit');
        try {
            $disk = Storage::disk('local');
            $sqlFiles = array_values(array_filter($disk->files('security-backups'), fn (string $path): bool => str_ends_with($path, '.sql.enc')));
            usort($sqlFiles, fn (string $left, string $right): int => $disk->lastModified($right) <=> $disk->lastModified($left));
            $sqlFile = $sqlFiles[0] ?? throw new RuntimeException('No encrypted backup found.');
            $prefix = substr($sqlFile, 0, -strlen('.sql.enc'));
            $paths = [$sqlFile, $prefix.'.env.enc', $prefix.'-private-files.tar.enc'];
            foreach ($paths as $path) {
                if (! $disk->exists($path) || $disk->size($path) < 1 || $disk->size($path) > 128 * 1024 * 1024) {
                    throw new RuntimeException('Missing or oversized encrypted backup.');
                }
            }
            $checks['complete_set'] = true;
            $checks['recent_files'] = collect($paths)->every(function (string $path) use ($disk, $maxAge): bool {
                $modified = $disk->lastModified($path);

                return $modified >= now()->subHours($maxAge)->getTimestamp() && $modified <= now()->getTimestamp() + 60;
            });
            $sql = $this->decryptBackup($disk, $sqlFile);
            $checks['sql_dump'] = preg_match('/^-- (?:MySQL|MariaDB) dump/m', substr($sql, 0, 4096)) === 1;
            unset($sql);
            $environment = $this->decryptBackup($disk, $paths[1]);
            $backupKey = Dotenv::parse($environment)['APP_KEY'] ?? '';
            $checks['environment_key_matches'] = $backupKey !== '' && hash_equals((string) config('app.key'), $backupKey);
            unset($environment, $backupKey);
            $archive = $this->decryptBackup($disk, $paths[2]);
            $checks['authenticated_encryption'] = true;
            $checks['private_archive_readable'] = $archive !== '' && Process::input($archive)->quietly()->timeout(30)->run(['tar', '-tf', '-'])->successful();
            unset($archive);
        } catch (Throwable) {
            // Backup and process exceptions may contain private paths or content; report checks only.
        } finally {
            unset($sql, $environment, $archive);
            ini_set('memory_limit', $originalMemoryLimit);
        }
        $healthy = ! in_array(false, $checks, true);
        $report = ['checked_at' => now()->toIso8601String(), 'healthy' => $healthy, 'checks' => $checks,
            'note' => 'This authenticates backup files and checks file age. It does not restore SQL, certify off-site/key custody, or replace an isolated restore exercise. Sets above 128 MiB per encrypted file need a separately reviewed streaming verifier.'];
        if ($this->option('record-status')) {
            try {
                if (! Storage::disk('local')->put('security-status/backups.json', json_encode($report, JSON_THROW_ON_ERROR), ['visibility' => 'private'])) {
                    throw new RuntimeException('Private verification status could not be saved.');
                }
            } catch (Throwable) {
                $this->error('Backup verification status could not be saved. Check private storage permissions.');

                return self::FAILURE;
            }
        }
        if ($this->option('json')) {
            $this->line(json_encode($report, JSON_PRETTY_PRINT | JSON_THROW_ON_ERROR));
        } else {
            $this->table(['Backup check', 'Passed'], collect($checks)->map(fn (bool $passed, string $name): array => [$name, $passed ? 'yes' : 'no'])->values()->all());
            $this->line($report['note']);
        }

        return $healthy ? self::SUCCESS : self::FAILURE;
    }

    private function decryptBackup(FilesystemAdapter $disk, string $path): string
    {
        $required = memory_get_usage(true) + $disk->size($path) * 6 + 16 * 1024 * 1024;
        if ($required > 512 * 1024 * 1024) {
            throw new RuntimeException('This backup needs a separately reviewed streaming verifier.');
        }
        $limit = ini_parse_quantity(ini_get('memory_limit'));
        if ($limit > 0 && $limit < $required) {
            if (ini_set('memory_limit', (string) $required) === false) {
                throw new RuntimeException('Insufficient verifier memory.');
            }
        }

        return Crypt::decryptString($disk->get($path) ?? '');
    }
}
