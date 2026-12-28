<?php

use Illuminate\Process\PendingProcess;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\Process;
use Illuminate\Support\Facades\Storage;

function encryptedBackupFixture(): string
{
    Storage::fake('local');
    $prefix = 'security-backups/snapshot-20261228';
    Storage::disk('local')->put($prefix.'.sql.enc', Crypt::encryptString("-- MySQL dump\n-- Private dummy resident data\n"));
    Storage::disk('local')->put($prefix.'.env.enc', Crypt::encryptString('APP_KEY="'.config('app.key')."\"\nDB_PASSWORD=private-dummy-backup-password\n"));
    Storage::disk('local')->put($prefix.'-private-files.tar.enc', Crypt::encryptString('private-archive-fixture'));

    return $prefix;
}

test('backup verification authenticates a complete set without restoring SQL or exposing private content', function () {
    encryptedBackupFixture();
    Process::fake();
    $memoryLimit = ini_get('memory_limit');

    expect(Artisan::call('security:verify-backups', ['--json' => true, '--record-status' => true]))->toBe(0);

    $output = Artisan::output();
    $report = json_decode($output, true, 512, JSON_THROW_ON_ERROR);
    expect($report['healthy'])->toBeTrue();
    expect($report['checks'])->not->toContain(false);
    expect($output)->not->toContain(config('app.key'), 'private-dummy-backup-password', 'Private dummy resident data', 'private-archive-fixture');
    expect(json_decode(Storage::disk('local')->get('security-status/backups.json'), true))->toBe($report);
    Process::assertRan(fn (PendingProcess $process): bool => $process->command === ['tar', '-tf', '-'] && $process->input === 'private-archive-fixture');
    Process::assertDidntRun(fn (PendingProcess $process): bool => $process->command !== ['tar', '-tf', '-']);
    expect(Storage::disk('local')->allFiles())->toHaveCount(4);
    expect(ini_get('memory_limit'))->toBe($memoryLimit);
});

test('incomplete or tampered backup sets fail without falling back to older evidence', function (string $failure) {
    $prefix = encryptedBackupFixture();
    Process::fake();
    if ($failure === 'missing') {
        Storage::disk('local')->delete($prefix.'.env.enc');
    } else {
        Storage::disk('local')->put($prefix.'.sql.enc', 'invalid ciphertext');
    }

    expect(Artisan::call('security:verify-backups', ['--json' => true, '--record-status' => true]))->toBe(1);

    expect(json_decode(Storage::disk('local')->get('security-status/backups.json'), true)['healthy'])->toBeFalse();
    Process::assertNothingRan();
})->with(['missing', 'tampered']);

test('verification rejects an expired backup even when its ciphertext authenticates', function () {
    $prefix = encryptedBackupFixture();
    Process::fake();
    touch(Storage::disk('local')->path($prefix.'.sql.enc'), now()->subHours(49)->getTimestamp());

    expect(Artisan::call('security:verify-backups', ['--json' => true]))->toBe(1);

    $report = json_decode(Artisan::output(), true);
    expect($report['checks']['recent_files'])->toBeFalse();
    expect($report['checks']['authenticated_encryption'])->toBeTrue();
    Process::assertRan(['tar', '-tf', '-']);
});

test('verification rejects a backup environment whose recovery key differs from the running application', function () {
    $prefix = encryptedBackupFixture();
    Process::fake();
    Storage::disk('local')->put($prefix.'.env.enc', Crypt::encryptString('APP_KEY=wrong-key'));

    expect(Artisan::call('security:verify-backups', ['--json' => true]))->toBe(1);

    expect(json_decode(Artisan::output(), true)['checks']['environment_key_matches'])->toBeFalse();
    Process::assertRan(['tar', '-tf', '-']);
});

test('archive validation failures reveal neither file names nor process errors', function () {
    encryptedBackupFixture();
    Process::fake(fn (): mixed => Process::result('', 'private-resident-path.jpg archive error', 1));

    expect(Artisan::call('security:verify-backups', ['--json' => true]))->toBe(1);

    expect(json_decode(Artisan::output(), true)['checks']['private_archive_readable'])->toBeFalse();
    expect(Artisan::output())->not->toContain('private-resident-path.jpg');
    Process::assertRan(['tar', '-tf', '-']);
});

test('backup verification reports missing backups without executing a process', function () {
    Storage::fake('local');
    Process::fake();

    expect(Artisan::call('security:verify-backups', ['--json' => true]))->toBe(1);

    expect(json_decode(Artisan::output(), true)['checks']['complete_set'])->toBeFalse();
    Process::assertNothingRan();
});

test('the newest incomplete backup fails instead of using an older complete set', function () {
    $prefix = encryptedBackupFixture();
    Process::fake();
    touch(Storage::disk('local')->path($prefix.'.sql.enc'), now()->subHour()->getTimestamp());
    Storage::disk('local')->put('security-backups/newer.sql.enc', Crypt::encryptString('-- MySQL dump'));

    expect(Artisan::call('security:verify-backups', ['--json' => true]))->toBe(1);

    expect(json_decode(Artisan::output(), true)['checks']['complete_set'])->toBeFalse();
    Process::assertNothingRan();
});

test('invalid backup age is rejected without reading backups', function (string $age) {
    Storage::fake('local');

    expect(Artisan::call('security:verify-backups', ['--max-age' => $age]))->toBe(1);

    expect(Storage::disk('local')->allFiles())->toBe([]);
})->with(['0', '721', 'invalid']);
