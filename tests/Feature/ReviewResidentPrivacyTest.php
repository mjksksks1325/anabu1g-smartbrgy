<?php

use App\Models\Resident;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;

test('privacy inventory identifies reviewed plaintext fields without exposing or changing resident values', function () {
    $resident = Resident::factory()->create(['first_name' => 'PrivateInventoryName', 'address' => 'Private inventory address']);
    $before = (array) DB::table('residents')->find($resident->id);

    expect(Artisan::call('security:privacy-inventory', ['--json' => true, '--verify-storage' => true]))->toBe(0);

    $output = Artisan::output();
    $report = json_decode($output, true);
    $entry = collect($report['tables'])->firstWhere('table', 'residents');
    expect($entry['encrypted_or_framework_encrypted'])->toContain('address', 'contact_number');
    expect($entry['reviewed_plaintext_fields'])->toContain('first_name', 'date_of_birth', 'special_groups');
    expect($output)->not->toContain('PrivateInventoryName', 'Private inventory address', $resident->resident_number);
    expect($report['retention_deletion_enabled'])->toBeFalse();
    expect((array) DB::table('residents')->find($resident->id))->toBe($before);
});

test('ciphertext verification reports corrupted storage by count only and never repairs it silently', function () {
    $resident = Resident::factory()->create();
    DB::table('residents')->where('id', $resident->id)->update(['address' => 'private-invalid-ciphertext']);

    expect(Artisan::call('security:privacy-inventory', ['--verify-storage' => true]))->toBe(1);

    expect(json_decode(Artisan::output(), true)['ciphertext_failures'])->toBe(1);
    expect(Artisan::output())->not->toContain('private-invalid-ciphertext');
    expect(DB::table('residents')->where('id', $resident->id)->value('address'))->toBe('private-invalid-ciphertext');
});

test('default privacy inventory does not claim historical ciphertext verification', function () {
    Resident::factory()->create();

    expect(Artisan::call('security:privacy-inventory'))->toBe(0);

    expect(json_decode(Artisan::output(), true)['storage_verified'])->toBeFalse();
});
