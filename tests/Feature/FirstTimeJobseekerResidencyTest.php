<?php

use App\CertificateType;
use App\Models\DocumentRequest;
use App\Models\IssuedCertificate;
use App\Models\Resident;
use App\Models\User;
use Illuminate\Support\Facades\Storage;

test('released jobseeker request history preserves once-only eligibility after an older certificate was purged', function (string $status, CertificateType $type, bool $eligible) {
    $resident = Resident::factory()->create();
    DocumentRequest::query()->create([
        'reference_code' => 'REQ-HISTORICAL-JOBSEEKER', 'resident_id' => $resident->id,
        'full_name' => $resident->full_name, 'address' => $resident->address,
        'document_type' => $type->value, 'status' => $status,
    ]);
    expect($resident->certificateEligibility(CertificateType::FirstTimeJobseeker)['eligible'])->toBe($eligible);
    $this->assertDatabaseEmpty('issued_certificates');
})->with([
    'released jobseeker request' => ['released', CertificateType::FirstTimeJobseeker, false],
    'pending jobseeker request' => ['pending', CertificateType::FirstTimeJobseeker, true],
    'rejected jobseeker request' => ['rejected', CertificateType::FirstTimeJobseeker, true],
    'another document released' => ['released', CertificateType::BarangayClearance, true],
]);

test('jobseeker issuance freezes completed calendar years and months instead of trusting supplied totals', function (string $today, string $startedOn, int $years, int $months, string $duration) {
    Storage::fake('public');
    $this->travelTo($today.' 09:00:00');
    $resident = Resident::factory()->create(['date_of_birth' => '1990-01-01']);
    $this->actingAs(User::factory()->assignedOperations()->create())->postJson(route('staff.issued-certificates.store'), [
        'certificate_type' => CertificateType::FirstTimeJobseeker->value,
        'resident_id' => $resident->id, 'resident_name' => $resident->full_name, 'address' => $resident->address,
        'residency_started_on' => $startedOn, 'residency_verified' => true,
        'first_time_jobseeker_confirmed' => true, 'oath_of_undertaking_confirmed' => true,
        'years_of_residency' => 99, 'months_of_residency' => 99,
    ])->assertOk();
    $certificate = IssuedCertificate::query()->sole();
    expect($certificate->resident_snapshot)->toMatchArray([
        'residency_started_on' => $startedOn, 'years_of_residency' => $years, 'months_of_residency' => $months,
        'residency_verified' => true, 'first_time_jobseeker_confirmed' => true, 'oath_of_undertaking_confirmed' => true,
    ]);
    $this->get(route('staff.issued-certificates.print', $certificate))->assertOk()->assertSeeText('for '.$duration);
    $this->travel(2)->years();
    $resident->update(['address' => 'Changed address']);
    $this->get(route('staff.issued-certificates.print', $certificate))->assertOk()->assertSeeText('for '.$duration)->assertDontSeeText('Changed address');
})->with([
    'exactly six months' => ['2026-12-30', '2026-06-30', 0, 6, '6 months'],
    'eleven months' => ['2026-12-30', '2026-01-30', 0, 11, '11 months'],
    'one year' => ['2026-12-30', '2025-12-30', 1, 0, '1 year'],
    'one year and one month' => ['2026-12-30', '2025-11-30', 1, 1, '1 year and 1 month'],
    'unfinished month is excluded' => ['2026-12-30', '2025-12-31', 0, 11, '11 months'],
    'years and months' => ['2026-12-30', '2025-10-30', 1, 2, '1 year and 2 months'],
    'February month end' => ['2027-02-28', '2026-08-31', 0, 6, '6 months'],
    'leap year February' => ['2028-02-29', '2027-08-31', 0, 6, '6 months'],
]);

test('jobseeker preview and request issuance reject ineligible residency without releasing the request', function (string $today, string $startedOn, string $message) {
    Storage::fake('public');
    $this->travelTo($today.' 09:00:00');
    $resident = Resident::factory()->create(['date_of_birth' => '2000-01-01']);
    $request = DocumentRequest::query()->create([
        'reference_code' => 'REQ-JOBSEEKER', 'resident_id' => $resident->id,
        'full_name' => $resident->full_name, 'address' => $resident->address,
        'document_type' => CertificateType::FirstTimeJobseeker->value, 'status' => 'ready_for_release',
    ]);
    $details = ['residency_started_on' => $startedOn, 'residency_verified' => 1, 'first_time_jobseeker_confirmed' => 1, 'oath_of_undertaking_confirmed' => 1];
    $this->actingAs(User::factory()->assignedOperations()->create())
        ->get(route('staff.document-requests.certificate-preview', [$request, ...$details]))
        ->assertUnprocessable()->assertSeeText($message);
    $this->postJson(route('staff.document-requests.issue', $request), $details)
        ->assertUnprocessable()->assertJsonPath('message', $message);
    $this->assertDatabaseEmpty('issued_certificates');
    expect($request->fresh()->status)->toBe('ready_for_release');
})->with([
    'one day short' => ['2026-12-29', '2026-06-30', 'First Time Jobseeker certification requires at least six months of verified residency in Anabu I-G.'],
    'February one day short' => ['2027-02-27', '2026-08-31', 'First Time Jobseeker certification requires at least six months of verified residency in Anabu I-G.'],
    'future date' => ['2026-12-30', '2026-12-31', 'Actual residency start date cannot be in the future.'],
    'before birth' => ['2026-12-30', '1999-12-31', 'Actual residency start date cannot be earlier than the resident\'s date of birth.'],
]);

test('jobseeker issuance requires each staff confirmation and the actual start date', function (string $missing, string $label) {
    Storage::fake('public');
    $this->travelTo('2026-12-30 09:00:00');
    $resident = Resident::factory()->create(['date_of_birth' => '1990-01-01']);
    $payload = [
        'certificate_type' => CertificateType::FirstTimeJobseeker->value,
        'resident_id' => $resident->id, 'resident_name' => $resident->full_name, 'address' => $resident->address,
        'residency_started_on' => '2026-01-01', 'residency_verified' => true,
        'first_time_jobseeker_confirmed' => true, 'oath_of_undertaking_confirmed' => true,
    ];
    $payload[$missing] = $missing === 'residency_started_on' ? null : false;
    $this->actingAs(User::factory()->assignedOperations()->create())->postJson(route('staff.issued-certificates.store'), $payload)
        ->assertUnprocessable()->assertJsonPath('message', 'Complete these details before issuing this certificate: '.$label.'.');
    $this->assertDatabaseEmpty('issued_certificates');
    $this->assertDatabaseEmpty('document_requests');
})->with([
    ['residency_started_on', 'Actual residency start date'],
    ['residency_verified', 'Residency verified by staff'],
    ['first_time_jobseeker_confirmed', 'First-time jobseeker eligibility confirmed by staff'],
    ['oath_of_undertaking_confirmed', 'Signed Oath of Undertaking confirmed by staff'],
]);

test('jobseeker request preview matches issuance and the same resident cannot receive a second certificate', function () {
    Storage::fake('public');
    $this->travelTo('2026-12-30 09:00:00');
    $resident = Resident::factory()->create(['date_of_birth' => '1990-01-01']);
    $request = DocumentRequest::query()->create([
        'reference_code' => 'REQ-JOBSEEKER', 'resident_id' => $resident->id,
        'full_name' => $resident->full_name, 'address' => $resident->address,
        'document_type' => CertificateType::FirstTimeJobseeker->value, 'status' => 'ready_for_release',
    ]);
    $details = ['residency_started_on' => '2026-06-30', 'residency_verified' => 1, 'first_time_jobseeker_confirmed' => 1, 'oath_of_undertaking_confirmed' => 1];
    $this->actingAs(User::factory()->assignedOperations()->create())->get(route('staff.document-requests.certificate-preview', [$request, ...$details]))
        ->assertOk()->assertSeeText('for 6 months');
    $this->assertDatabaseEmpty('issued_certificates');
    $this->postJson(route('staff.document-requests.issue', $request), $details)->assertOk();
    expect($request->fresh()->status)->toBe('released');
    $this->postJson(route('staff.issued-certificates.store'), [
        'certificate_type' => CertificateType::FirstTimeJobseeker->value,
        'resident_id' => $resident->id, 'resident_name' => $resident->full_name, 'address' => $resident->address, ...$details,
    ])->assertUnprocessable()->assertJsonPath('message', 'A First Time Jobseeker certificate has already been issued to this resident.');
    $this->assertDatabaseCount('issued_certificates', 1);
});

test('jobseeker request validation rejects malformed dates and confirmation values', function () {
    $request = DocumentRequest::query()->create([
        'reference_code' => 'REQ-JOBSEEKER', 'full_name' => 'Test Resident', 'address' => 'Test address',
        'document_type' => CertificateType::FirstTimeJobseeker->value, 'status' => 'ready_for_release',
    ]);
    $this->actingAs(User::factory()->assignedOperations()->create())->postJson(route('staff.document-requests.issue', $request), [
        'residency_started_on' => '2026-02-30', 'residency_verified' => 'yes',
        'first_time_jobseeker_confirmed' => ['true'], 'oath_of_undertaking_confirmed' => 'confirmed',
    ])->assertJsonValidationErrors(['residency_started_on', 'residency_verified', 'first_time_jobseeker_confirmed', 'oath_of_undertaking_confirmed']);
    $this->assertDatabaseEmpty('issued_certificates');
});
