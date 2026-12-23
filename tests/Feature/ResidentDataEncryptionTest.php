<?php

use App\Models\BarangayProtectionOrder;
use App\Models\DocumentRequest;
use App\Models\Incident;
use App\Models\IssuedCertificate;
use App\Models\Resident;
use App\Models\ResidentRegistrationApplication;
use App\Models\ResidentRequestRestriction;
use Illuminate\Contracts\Encryption\DecryptException;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;

test('private resident fields are encrypted in storage and readable through their models', function (Closure $create, string $field, string $plaintext) {
    $record = $create();

    $stored = DB::table($record->getTable())->where('id', $record->getKey())->value($field);

    expect($stored)->not->toBe($plaintext);
    expect(Crypt::decryptString($stored))->toBe($plaintext);
    expect($record->fresh()->getAttribute($field))->toBe($plaintext);
})->with([
    'resident address' => [fn () => Resident::factory()->create(['address' => 'Pribadong tirahan ñ']), 'address', 'Pribadong tirahan ñ'],
    'resident contact' => [fn () => Resident::factory()->create(['contact_number' => '+639171234567']), 'contact_number', '+639171234567'],
    'request email' => [fn () => DocumentRequest::create(['reference_code' => 'REQ-PRIVATE', 'document_type' => 'Barangay Clearance', 'full_name' => 'Test Resident', 'address' => 'Test address', 'email' => 'resident@example.test']), 'email', 'resident@example.test'],
    'request address' => [fn () => DocumentRequest::create(['reference_code' => 'REQ-ADDRESS', 'document_type' => 'Barangay Clearance', 'full_name' => 'Test Resident', 'address' => 'Private request address']), 'address', 'Private request address'],
    'incident narrative' => [fn () => Incident::factory()->create(['details' => 'Confidential incident narrative']), 'details', 'Confidential incident narrative'],
    'incident resolution' => [fn () => Incident::factory()->create(['resolution_notes' => 'Confidential resolution']), 'resolution_notes', 'Confidential resolution'],
    'BPO protected person' => [fn () => BarangayProtectionOrder::factory()->create(['protected_person' => 'Protected Test Resident']), 'protected_person', 'Protected Test Resident'],
    'BPO notes' => [fn () => BarangayProtectionOrder::factory()->create(['internal_remarks' => 'Confidential protection order notes']), 'internal_remarks', 'Confidential protection order notes'],
    'restriction reason' => [fn () => ResidentRequestRestriction::factory()->create(['internal_reason' => 'Confidential review reason']), 'internal_reason', 'Confidential review reason'],
    'application review notes' => [fn () => ResidentRegistrationApplication::factory()->create(['remarks' => 'Private application review']), 'remarks', 'Private application review'],
]);

test('incident attachment metadata is encrypted and nullable private fields stay null', function () {
    $attachments = [['path' => 'incidents/private-evidence.jpg', 'name' => 'Confidential evidence']];
    $incident = Incident::factory()->create(['attachments' => $attachments, 'resolution_notes' => null]);
    $stored = DB::table('incidents')->where('id', $incident->id)->first();

    expect($stored->attachments)->not->toContain('Confidential evidence', 'private-evidence.jpg');
    expect(json_decode(Crypt::decryptString($stored->attachments), true, 512, JSON_THROW_ON_ERROR))->toBe($attachments);
    expect($incident->fresh()->attachments)->toBe($attachments);
    expect($stored->resolution_notes)->toBeNull();
    expect($incident->fresh()->resolution_notes)->toBeNull();
});

test('legacy JSON metadata and long private narratives survive the encryption migration', function () {
    $attachments = [['path' => 'incidents/legacy-evidence.jpg']];
    $narrative = str_repeat('Pribadong detalye ñ. ', 1000);
    $incident = Incident::factory()->create(['remarks' => null]);
    $timestamp = $incident->getRawOriginal('updated_at');
    DB::table('incidents')->where('id', $incident->id)->update([
        'details' => $narrative,
        'attachments' => json_encode($attachments, JSON_THROW_ON_ERROR),
    ]);
    $migration = require database_path('migrations/2026_12_23_185628_encrypt_private_resident_data.php');

    $migration->up();

    expect($incident->fresh()->details)->toBe($narrative);
    expect($incident->fresh()->attachments)->toBe($attachments);
    expect($incident->fresh()->remarks)->toBeNull();
    expect($incident->fresh()->getRawOriginal('updated_at'))->toBe($timestamp);
});

test('certificate snapshots keep personal details encrypted without changing certificate data', function () {
    $snapshot = ['full_name' => 'Test Resident', 'address' => 'Private home address', 'date_of_birth' => '1990-02-03'];
    $certificate = IssuedCertificate::create([
        'certificate_number' => 'CERT-PRIVATE', 'verification_code' => 'PRIVATECERTCODE',
        'certificate_type' => 'Barangay Clearance', 'resident_name' => 'Test Resident',
        'resident_snapshot' => $snapshot, 'issued_at' => now(),
    ]);

    $stored = DB::table('issued_certificates')->where('id', $certificate->id)->value('resident_snapshot');

    expect($stored)->not->toContain('Private home address', '1990-02-03');
    expect(json_decode(Crypt::decryptString($stored), true, 512, JSON_THROW_ON_ERROR))->toBe($snapshot);
    expect($certificate->fresh()->resident_snapshot)->toBe($snapshot);
});

test('unreadable encrypted resident data fails closed instead of returning plaintext', function () {
    $resident = Resident::factory()->create();
    DB::table('residents')->where('id', $resident->id)->update(['contact_number' => 'invalid stored payload']);

    expect(fn () => $resident->fresh()->contact_number)->toThrow(DecryptException::class);
});

test('the encryption migration converts legacy values once and preserves archived residents', function () {
    $resident = Resident::factory()->archived()->create();
    DB::table('residents')->where('id', $resident->id)->update(['contact_number' => '+639171234567']);
    $migration = require database_path('migrations/2026_12_23_185628_encrypt_private_resident_data.php');

    $migration->up();
    $encrypted = DB::table('residents')->where('id', $resident->id)->value('contact_number');
    $migration->up();

    expect(Crypt::decryptString($encrypted))->toBe('+639171234567');
    expect(DB::table('residents')->where('id', $resident->id)->value('contact_number'))->toBe($encrypted);
    expect(Resident::withTrashed()->findOrFail($resident->id)->contact_number)->toBe('+639171234567');
});

test('rolling back the encryption migration restores legacy contact values', function () {
    $resident = Resident::factory()->create(['contact_number' => '+639171234567']);
    $migration = require database_path('migrations/2026_12_23_185628_encrypt_private_resident_data.php');

    $migration->down();

    expect(DB::table('residents')->where('id', $resident->id)->value('contact_number'))->toBe('+639171234567');

    $migration->up();
    expect($resident->fresh()->contact_number)->toBe('+639171234567');
});

test('session storage encrypts resident details and still restores them on the next request', function () {
    $session = app('session')->driver();
    $session->start();
    $session->put('private_resident_draft', 'Confidential resident address');

    $session->save();
    $stored = $session->getHandler()->read($session->getId());

    expect($stored)->not->toContain('Confidential resident address');
    $session->replace([]);
    $session->start();
    expect($session->get('private_resident_draft'))->toBe('Confidential resident address');
});
