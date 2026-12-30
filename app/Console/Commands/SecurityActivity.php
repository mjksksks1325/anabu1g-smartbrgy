<?php

namespace App\Console\Commands;

use DateTimeImmutable;
use Exception;
use Illuminate\Console\Attributes\Description;
use Illuminate\Console\Attributes\Signature;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\Storage;
use Throwable;

#[Signature('security:activity {--minutes=60 : Review the last 1 to 10080 minutes} {--fail-on=20 : Fail when this many recorded events are found} {--record-status : Save a private scheduler heartbeat} {--json : Print aggregate JSON only}')]
#[Description('Summarize private security logs without printing credentials or resident information')]
class SecurityActivity extends Command
{
    /**
     * Execute the console command.
     */
    public function handle(): int
    {
        $minutes = filter_var($this->option('minutes'), FILTER_VALIDATE_INT);
        $threshold = filter_var($this->option('fail-on'), FILTER_VALIDATE_INT);
        if ($minutes === false || $minutes < 1 || $minutes > 10080 || $threshold === false || $threshold < 1) {
            $this->error('Use 1 to 10080 minutes and a positive event threshold.');

            return self::FAILURE;
        }
        $path = (string) config('logging.channels.security.path', storage_path('logs/security.log'));
        $pattern = dirname($path).'/'.pathinfo($path, PATHINFO_FILENAME).'*.'.pathinfo($path, PATHINFO_EXTENSION);
        $cutoff = now()->subMinutes($minutes)->getTimestamp();
        $actions = [];
        $filesScanned = 0;
        foreach (glob($pattern) ?: [] as $file) {
            if (! $this->mayContainRecentEvents($file, $path, $cutoff)) {
                continue;
            }
            $stream = fopen($file, 'r');
            if ($stream === false) {
                $this->error('A security log could not be read.');

                return self::FAILURE;
            }
            $filesScanned++;
            try {
                while (($line = fgets($stream, 16384)) !== false) {
                    $entry = json_decode($line, true);
                    $action = $entry['context']['action'] ?? null;
                    $date = $entry['datetime'] ?? null;
                    if (! is_string($date) || strlen($date) > 64 || ! in_array($action, ['auth.failed', 'access.denied', 'request.throttled', 'csrf.rejected', 'files.probed'], true)) {
                        continue;
                    }
                    try {
                        $timestamp = (new DateTimeImmutable($date))->getTimestamp();
                    } catch (Exception) {
                        continue;
                    }
                    if ($timestamp >= $cutoff) {
                        $actions[$action] = ($actions[$action] ?? 0) + 1;
                    }
                }
            } finally {
                fclose($stream);
            }
        }
        ksort($actions);
        $events = array_sum($actions);
        $summary = ['window_minutes' => $minutes, 'events' => $events, 'actions' => $actions, 'files_scanned' => $filesScanned, 'threshold_reached' => $events >= $threshold,
            'note' => 'Repeated events from one client, route and action are sampled once per minute.'];
        if ($this->option('record-status')) {
            try {
                $saved = Storage::disk('local')->put('security-status/activity.json', json_encode([
                    'checked_at' => now()->toIso8601String(),
                    'healthy' => ! $summary['threshold_reached'],
                    'summary' => $summary,
                ], JSON_THROW_ON_ERROR), ['visibility' => 'private']);
                if (! $saved) {
                    throw new Exception('Private status could not be saved.');
                }
            } catch (Throwable) {
                $this->error('Security monitoring status could not be saved. Check private storage permissions.');

                return self::FAILURE;
            }
        }
        if ($this->option('json')) {
            $this->line(json_encode($summary, JSON_PRETTY_PRINT | JSON_THROW_ON_ERROR));
        } else {
            $this->line($events.' recorded security events in the last '.$minutes.' minutes.');
            $this->table(['Action', 'Recorded events'], collect($actions)->map(fn (int $count, string $action): array => [$action, $count])->values()->all());
            $this->line($summary['note']);
        }

        return $summary['threshold_reached'] ? self::FAILURE : self::SUCCESS;
    }

    private function mayContainRecentEvents(string $file, string $configuredPath, int $cutoff): bool
    {
        $base = preg_quote(pathinfo($configuredPath, PATHINFO_FILENAME), '/');
        $extension = preg_quote(pathinfo($configuredPath, PATHINFO_EXTENSION), '/');
        if (preg_match('/^'.$base.'-(\d{4}-\d{2}-\d{2})\.'.$extension.'$/', basename($file), $matches) !== 1) {
            return true;
        }
        $day = DateTimeImmutable::createFromFormat('!Y-m-d', $matches[1]);
        if ($day === false || $day->format('Y-m-d') !== $matches[1]) {
            return true;
        }

        // Rotation uses the application's timezone. Re-read recently modified archives too, in case they were restored.
        return $day->modify('+1 day')->getTimestamp() > $cutoff || filemtime($file) >= $cutoff;
    }
}
