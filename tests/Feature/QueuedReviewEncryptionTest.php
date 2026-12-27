<?php

use App\Notifications\ResidentRegistrationReviewedNotification;
use Illuminate\Notifications\AnonymousNotifiable;
use Illuminate\Notifications\SendQueuedNotifications;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Queue;

test('queued registration review email encrypts its private notes and recipient while retaining its delivery data', function () {
    $notification = new ResidentRegistrationReviewedNotification('REG-PRIVATE', 'declined', 'Private review remarks', '2026-12-28');
    $recipient = (new AnonymousNotifiable)->route('mail', 'private-recipient@example.test');
    $job = new SendQueuedNotifications($recipient, $notification, ['mail']);
    $job->beforeCommit();

    Queue::connection('database')->push($job);

    $payload = DB::table('jobs')->sole()->payload;
    expect($payload)->not->toContain('Private review remarks', 'private-recipient@example.test');
    $command = json_decode($payload, true, 512, JSON_THROW_ON_ERROR)['data']['command'];
    $decrypted = Crypt::decrypt($command);
    expect($decrypted)->toContain('Private review remarks', 'private-recipient@example.test', 'REG-PRIVATE');
});

test('the legacy queue migration encrypts pending and failed review payloads without processing mail or changing retry metadata', function () {
    $notification = new ResidentRegistrationReviewedNotification('REG-LEGACY', 'declined', 'Legacy private review', '2026-12-28');
    $recipient = (new AnonymousNotifiable)->route('mail', 'legacy-private@example.test');
    $job = new SendQueuedNotifications($recipient, $notification, ['mail']);
    $job->shouldBeEncrypted = false;
    $job->beforeCommit();
    Queue::connection('database')->push($job);
    $pending = DB::table('jobs')->sole();
    DB::table('failed_jobs')->insert(['uuid' => 'test-legacy-review', 'connection' => 'database', 'queue' => 'default', 'payload' => $pending->payload, 'exception' => 'Delivery failed', 'failed_at' => now()]);
    $migration = require database_path('migrations/2026_12_28_041807_encrypt_legacy_queued_review_payloads.php');

    $migration->up();
    $encrypted = DB::table('jobs')->sole();
    $migration->up();

    expect($encrypted->payload)->not->toContain('Legacy private review', 'legacy-private@example.test');
    expect(DB::table('failed_jobs')->sole()->payload)->not->toContain('Legacy private review', 'legacy-private@example.test');
    $command = json_decode($encrypted->payload, true, 512, JSON_THROW_ON_ERROR)['data']['command'];
    expect(Crypt::decrypt($command))->toContain('Legacy private review', 'legacy-private@example.test');
    expect($encrypted->attempts)->toBe($pending->attempts);
    expect($encrypted->available_at)->toBe($pending->available_at);
    expect($encrypted->reserved_at)->toBe($pending->reserved_at);
    expect(DB::table('jobs')->sole()->payload)->toBe($encrypted->payload);
    $migration->down();
    expect(DB::table('jobs')->sole()->payload)->toBe($pending->payload);
});
