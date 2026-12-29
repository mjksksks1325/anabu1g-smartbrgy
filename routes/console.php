<?php

use Illuminate\Foundation\Inspiring;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Schedule;

Artisan::command('inspire', function () {
    $this->comment(Inspiring::quote());
})->purpose('Display an inspiring quote');

Schedule::command('restrictions:expire')->hourly()->withoutOverlapping();
Schedule::command('certificates:purge-expired')->dailyAt('02:00')->withoutOverlapping();
Schedule::command('certificates:purge-draft-evidence')->dailyAt('02:30')->withoutOverlapping();

Schedule::command('security:activity --minutes=5 --fail-on=20 --record-status --json')
    ->everyFiveMinutes()->withoutOverlapping(10);

Schedule::command('security:verify-backups --record-status --json')
    ->hourly()->withoutOverlapping(10);

Schedule::command('security:alerts --record --send --json')
    ->everyFiveMinutes()->withoutOverlapping(10)
    ->when(fn (): bool => (bool) config('security_operations.alerts.enabled') && (bool) config('security_operations.alerts.email_enabled'));
