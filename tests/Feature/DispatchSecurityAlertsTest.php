<?php

use App\Notifications\SecurityReadinessAlert;
use Illuminate\Console\Scheduling\Schedule;
use Illuminate\Notifications\AnonymousNotifiable;
use Illuminate\Notifications\SendQueuedNotifications;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Facades\Queue;
use Illuminate\Support\Facades\Storage;

test('alert preview creates no files or notifications while standby flags are disabled', function () {
    Notification::fake();
    Storage::fake('local');

    expect(Artisan::call('security:alerts', ['--json' => true]))->toBe(0);

    expect(json_decode(Artisan::output(), true)['mode'])->toBe('standby');
    expect(Storage::disk('local')->allFiles())->toBe([]);
    Notification::assertNothingSent();
});

test('explicit delivery is refused without activation or valid SMTP setup', function (array $settings) {
    Notification::fake();
    config($settings);

    expect(Artisan::call('security:alerts', ['--send' => true]))->toBe(1);

    Notification::assertNothingSent();
})->with([
    'disabled' => [[]],
    'missing recipients' => [['security_operations.alerts.enabled' => true, 'security_operations.alerts.email_enabled' => true]],
    'log mailer' => [['security_operations.alerts.enabled' => true, 'security_operations.alerts.email_enabled' => true, 'security_operations.alerts.recipients' => ['security@example.test'], 'mail.default' => 'log']],
]);

test('activated email alerts contain safe check codes and repeated dispatch is suppressed', function () {
    Notification::fake();
    Storage::fake('local');
    config(['security_operations.alerts.enabled' => true, 'security_operations.alerts.email_enabled' => true,
        'security_operations.alerts.recipients' => ['security@example.test'], 'mail.default' => 'smtp', 'mail.from.address' => 'security@example.test']);

    expect(Artisan::call('security:alerts', ['--send' => true, '--record' => true]))->toBe(0);

    $report = json_decode(Artisan::output(), true);
    expect($report['queued'])->toBe(1);
    Notification::assertSentOnDemand(SecurityReadinessAlert::class, function (SecurityReadinessAlert $notification): bool {
        expect($notification->checks)->toContain('production_environment');

        return true;
    });
    expect(Artisan::call('security:alerts', ['--send' => true]))->toBe(0);
    expect(json_decode(Artisan::output(), true)['suppressed_by_cooldown'])->toBeTrue();
    Notification::assertSentOnDemandTimes(SecurityReadinessAlert::class, 1);
});

test('the new alert schedule cannot activate with default configuration', function () {
    $event = collect(app(Schedule::class)->events())->first(fn ($event): bool => str_contains($event->command ?? '', 'security:alerts'));

    expect($event->filtersPass($this->app))->toBeFalse();
});

test('queued security alerts protect recipient information without delivering mail', function () {
    $recipient = (new AnonymousNotifiable)->route('mail', 'private-alert-recipient@example.test');
    $job = new SendQueuedNotifications($recipient, new SecurityReadinessAlert(['database_runtime_security']), ['mail']);
    $job->beforeCommit();

    Queue::connection('database')->push($job);

    $payload = DB::table('jobs')->sole()->payload;
    expect($payload)->not->toContain('private-alert-recipient@example.test', 'database_runtime_security');
    $command = json_decode($payload, true, 512, JSON_THROW_ON_ERROR)['data']['command'];
    expect(Crypt::decrypt($command))->toContain('private-alert-recipient@example.test', 'database_runtime_security');
});

test('a private status write failure does not remove suppression for an already accepted alert', function () {
    Notification::fake();
    Storage::fake('local');
    Storage::disk('local')->makeDirectory('security-status/alerts.json');
    config(['security_operations.alerts.enabled' => true, 'security_operations.alerts.email_enabled' => true,
        'security_operations.alerts.recipients' => ['security@example.test'], 'mail.default' => 'smtp', 'mail.from.address' => 'security@example.test']);

    expect(Artisan::call('security:alerts', ['--send' => true, '--record' => true]))->toBe(1);

    expect(Artisan::call('security:alerts', ['--send' => true]))->toBe(0);
    expect(json_decode(Artisan::output(), true)['suppressed_by_cooldown'])->toBeTrue();
    Notification::assertSentOnDemandTimes(SecurityReadinessAlert::class, 1);
});
