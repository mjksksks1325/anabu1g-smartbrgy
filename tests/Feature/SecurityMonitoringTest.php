<?php

use App\Models\User;
use Illuminate\Console\Scheduling\Schedule;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Storage;
use Monolog\Formatter\JsonFormatter;

function privateSecurityLog(): string
{
    Storage::fake('local');
    $path = Storage::disk('local')->path('security.log');
    config(['logging.channels.security' => ['driver' => 'single', 'path' => $path, 'level' => 'warning', 'formatter' => JsonFormatter::class]]);
    Log::forgetChannel('security');

    return $path;
}

test('the activity monitor skips untouched rotated archives outside its time window', function () {
    $path = privateSecurityLog();
    $this->travelTo('2026-12-31 12:00:00');
    $event = json_encode(['datetime' => now()->toIso8601String(), 'context' => ['action' => 'access.denied']]).PHP_EOL;
    $old = dirname($path).'/security-2026-12-29.log';
    file_put_contents($old, $event);
    touch($old, now()->subDays(2)->timestamp);
    file_put_contents(dirname($path).'/security-2026-12-31.log', $event);

    expect(Artisan::call('security:activity', ['--minutes' => 5, '--json' => true]))->toBe(0);
    $summary = json_decode(Artisan::output(), true, 512, JSON_THROW_ON_ERROR);
    expect($summary['files_scanned'])->toBe(1);
    expect($summary['events'])->toBe(1);
});

test('the activity monitor includes midnight crossings restored archives and undated logs', function () {
    $path = privateSecurityLog();
    $this->travelTo('2026-12-31 00:02:00');
    $event = static fn (string $date): string => json_encode(['datetime' => $date, 'context' => ['action' => 'access.denied']]).PHP_EOL;
    file_put_contents(dirname($path).'/security-2026-12-30.log', $event('2026-12-30T23:59:00+08:00').$event('2026-12-30T23:50:00+08:00'));
    file_put_contents(dirname($path).'/security-2026-12-31.log', $event('2026-12-31T00:01:00+08:00'));
    file_put_contents(dirname($path).'/security-2026-12-25.log', $event('2026-12-31T00:00:00+08:00'));
    file_put_contents($path, $event('2026-12-31T00:00:30+08:00'));

    expect(Artisan::call('security:activity', ['--minutes' => 5, '--json' => true]))->toBe(0);
    $summary = json_decode(Artisan::output(), true, 512, JSON_THROW_ON_ERROR);
    expect($summary['files_scanned'])->toBe(4);
    expect($summary['events'])->toBe(4);
});

test('failed login monitoring never records credentials email tokens or the raw client address', function () {
    $path = privateSecurityLog();

    $this->withServerVariables(['REMOTE_ADDR' => '203.0.113.21'])->postJson(route('login.store'), [
        'email' => 'private-person@example.test', 'password' => 'Private-Password-2026.',
    ])->assertUnprocessable();

    $record = file_get_contents($path);
    expect($record)->not->toContain('private-person@example.test', 'Private-Password-2026.', '203.0.113.21');
    $context = json_decode($record, true, 512, JSON_THROW_ON_ERROR)['context'];
    expect($context['action'])->toBe('auth.failed');
    expect($context['route'])->toBe('login.store');
    expect($context['status'])->toBe(422);
    expect($context['client'])->toHaveLength(64);
});

test('repeated denied requests are recorded once per minute and summarized without personal information', function () {
    $path = privateSecurityLog();
    $staff = User::factory()->create(['role' => 'staff', 'staff_permissions' => ['dashboard.view']]);
    $this->actingAs($staff);

    $this->getJson(route('staff.residents.index'))->assertForbidden();
    $this->getJson(route('staff.residents.index'))->assertForbidden();

    expect(file($path, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES))->toHaveCount(1);
    expect(Artisan::call('security:activity', ['--json' => true]))->toBe(0);
    $summary = json_decode(Artisan::output(), true, 512, JSON_THROW_ON_ERROR);
    expect($summary['events'])->toBe(1);
    expect($summary['actions'])->toBe(['access.denied' => 1]);
    expect(json_encode($summary))->not->toContain($staff->name, $staff->email);
});

test('the activity monitor returns a failing status when the configured event threshold is reached', function () {
    privateSecurityLog();
    Log::channel('security')->warning('Suspicious request', ['action' => 'request.throttled', 'route' => 'login.store', 'status' => 429, 'client' => 'pseudonymous']);

    $this->artisan('security:activity', ['--fail-on' => 1, '--json' => true])->assertFailed();
});

test('successful authentication does not create a suspicious activity record', function () {
    privateSecurityLog();
    $user = User::factory()->create(['role' => 'staff', 'staff_permissions' => ['dashboard.view']]);

    $this->postJson(route('login.store'), ['email' => $user->email, 'password' => 'password'])->assertOk();

    Storage::disk('local')->assertMissing('security.log');
});

test('recorded monitoring status is private and becomes unhealthy when the event threshold is reached', function () {
    privateSecurityLog();
    Storage::fake('public');
    Log::channel('security')->warning('Suspicious request', ['action' => 'auth.failed', 'email' => 'never-copy-this@example.test']);

    expect(Artisan::call('security:activity', ['--record-status' => true, '--json' => true, '--fail-on' => 1]))->toBe(1);

    $json = Storage::disk('local')->get('security-status/activity.json');
    expect(json_decode($json, true)['healthy'])->toBeFalse();
    expect($json)->not->toContain('never-copy-this@example.test');
    Storage::disk('public')->assertMissing('security-status/activity.json');
});

test('monitoring commands are scheduled with bounded overlap prevention', function () {
    $events = app(Schedule::class)->events();
    $activity = collect($events)->first(fn ($event): bool => str_contains($event->command ?? '', 'security:activity'));
    $backups = collect($events)->first(fn ($event): bool => str_contains($event->command ?? '', 'security:verify-backups'));

    expect($activity)->not->toBeNull();
    expect($activity->expression)->toBe('*/5 * * * *');
    expect($activity->withoutOverlapping)->toBeTrue();
    expect($activity->command)->toContain('--record-status');
    expect($backups)->not->toBeNull();
    expect($backups->expression)->toBe('0 * * * *');
    expect($backups->withoutOverlapping)->toBeTrue();
});
