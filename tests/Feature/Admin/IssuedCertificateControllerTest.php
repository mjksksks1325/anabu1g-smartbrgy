<?php

use App\CertificateDocument;
use App\CertificateType;
use App\Models\DocumentRequest;
use App\Models\IssuedCertificate;
use App\Models\Resident;
use App\Models\User;
use App\Models\VoterRegistration;
use Illuminate\Contracts\Filesystem\Filesystem;
use Illuminate\Filesystem\FilesystemManager;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;

use function Pest\Laravel\mock;

dataset('certificate types', [
    'barangay clearance' => [CertificateType::BarangayClearance, 25, 'admin.certificates.barangay-clearance'],
    'residency' => [CertificateType::CertificateOfResidency, 25, 'admin.certificates.residency'],
    'indigency' => [CertificateType::CertificateOfIndigency, 0, 'admin.certificates.indigency'],
    'registered voter' => [CertificateType::RegisteredVoterCertification, 25, 'admin.certificates.registered-voter'],
    'barangay ID' => [CertificateType::BarangayId, 100, 'admin.certificates.barangay-id'],
    'first-time jobseeker' => [CertificateType::FirstTimeJobseeker, 0, 'admin.certificates.first-time-jobseeker'],
    'business clearance' => [CertificateType::BusinessClearance, 200, 'admin.certificates.business-clearance'],
]);

it('requires authentication for certificate administration endpoints', function () {
    $documentRequest = DocumentRequest::query()->create([
        'reference_code' => 'REQ-2026-GUEST',
        'document_type' => CertificateType::BarangayClearance->value,
        'full_name' => 'Juan Dela Cruz',
        'address' => 'Anabu I-G, Imus City',
        'status' => 'ready_for_release',
    ]);
    $certificate = IssuedCertificate::query()->create([
        'certificate_number' => 'CERT-2026-GUEST',
        'verification_code' => 'GUESTVERIFYCODE1',
        'certificate_type' => CertificateType::BarangayClearance->value,
        'resident_name' => 'Juan Dela Cruz',
        'amount_paid' => 50,
        'issued_at' => now(),
    ]);

    $this->postJson(route('staff.issued-certificates.store'))->assertUnauthorized();
    $this->getJson(route('staff.issued-certificates.index'))->assertUnauthorized();
    $this->postJson(route('staff.document-requests.issue', $documentRequest))->assertUnauthorized();
    $this->get(route('staff.issued-certificates.print', $certificate))
        ->assertRedirect(route('login'));
});

it('lists issued certificates with reprint and verification links', function () {
    $user = User::factory()->assignedOperations()->create();
    $certificate = IssuedCertificate::query()->create([
        'certificate_number' => 'CERT-2026-HISTORY',
        'verification_code' => 'HISTORYVERIFYCODE',
        'certificate_type' => CertificateType::BarangayClearance->value,
        'resident_name' => 'Maria Santos',
        'amount_paid' => 50,
        'issued_at' => '2026-09-16 09:30:00',
        'issued_by' => 'Records Officer',
    ]);

    $this->actingAs($user)
        ->getJson(route('staff.issued-certificates.index'))
        ->assertOk()
        ->assertJsonPath('data.0.certificate_number', 'CERT-2026-HISTORY')
        ->assertJsonPath('data.0.resident_name', 'Maria Santos')
        ->assertJsonPath('data.0.source', 'onsite')
        ->assertJsonPath('data.0.print_url', route('staff.issued-certificates.print', $certificate))
        ->assertJsonPath('data.0.verification_url', route('certificate.verify', 'HISTORYVERIFYCODE'));
});

it('issues every supported online request with the server fee and a real QR file', function (
    CertificateType $certificateType,
    int $expectedFee,
) {
    Storage::fake('public');
    Storage::fake('local');
    $user = User::factory()->assignedOperations()->create(['name' => 'Records Officer']);
    $resident = Resident::factory()->create([
        'date_of_birth' => '1990-01-01', 'nationality' => 'Filipino', 'is_verified_indigent' => true, 'is_in_good_standing' => true,
        'photo_path' => UploadedFile::fake()->image('resident.jpg')->store('resident-photos', 'local'),
    ]);
    VoterRegistration::factory()->create(['resident_id' => $resident->id]);
    $documentRequest = DocumentRequest::query()->create([
        'resident_id' => $resident->id,
        'reference_code' => 'REQ-'.Str::upper(Str::random(12)),
        'document_type' => $certificateType->value,
        'full_name' => 'Maria Santos',
        'address' => 'Anabu I-G, Imus City',
        'purpose' => 'Employment requirement',
        'status' => 'ready_for_release',
    ]);

    $response = $this->actingAs($user)
        ->postJson(route('staff.document-requests.issue', $documentRequest), ['residing_since' => '2000-01', 'residency_started_on' => '2000-01-01', 'residency_verified' => true, 'first_time_jobseeker_confirmed' => true, 'oath_of_undertaking_confirmed' => true]);

    $response
        ->assertOk()
        ->assertJsonPath('success', true)
        ->assertJsonPath('certificate.certificate_type', $certificateType->value)
        ->assertJsonPath('certificate.issued_by', 'Records Officer');
    $certificate = IssuedCertificate::query()->sole();
    expect((float) $certificate->amount_paid)->toBe((float) $expectedFee);
    expect($certificate->qr_code_path)->toStartWith('/storage/qrcodes/');
    expect($response->json('verification_url'))->toBe(route('certificate.verify', $certificate->verification_code));
    expect($response->json('print_url'))->toBe(route('staff.issued-certificates.print', $certificate));
    Storage::disk('public')->assertExists(Str::after($certificate->qr_code_path, '/storage/'));
    expect($documentRequest->fresh())
        ->status->toBe('released')
        ->remarks->toBe('Certificate issued successfully.');
})->with('certificate types');

it('creates and links an onsite request while using the server fee', function () {
    Storage::fake('public');
    $user = User::factory()->assignedOperations()->create(['name' => 'Barangay Clerk']);

    $response = $this->actingAs($user)->postJson(route('staff.issued-certificates.store'), [
        'certificate_type' => CertificateType::BusinessClearance->value,
        'resident_name' => 'Ana Reyes',
        'address' => 'Anabu I-G, Imus City',
        'purpose' => 'Business permit',
        'amount_paid' => 1,
    ]);

    $response->assertOk()->assertJsonPath('success', true);

    $certificate = IssuedCertificate::query()->sole();
    $documentRequest = DocumentRequest::query()->sole();

    expect((float) $certificate->amount_paid)->toBe(200.0)
        ->and($certificate->document_request_id)->toBe($documentRequest->id)
        ->and($documentRequest->source)->toBe('onsite')
        ->and($documentRequest->status)->toBe('released')
        ->and($documentRequest->address)->toBe('Anabu I-G, Imus City');

    Storage::disk('public')->assertExists(
        Str::after($certificate->qr_code_path, '/storage/')
    );
});

it('links an onsite certificate to an eligible resident record', function () {
    Storage::fake('public');
    $user = User::factory()->assignedOperations()->create();
    $resident = Resident::factory()->create([
        'first_name' => 'Ana',
        'middle_name' => null,
        'last_name' => 'Reyes',
        'date_of_birth' => '1990-01-01',
    ]);

    $this->actingAs($user)->postJson(route('staff.issued-certificates.store'), [
        'resident_id' => $resident->id,
        'certificate_type' => CertificateType::CertificateOfResidency->value,
        'resident_name' => 'Client supplied name is replaced',
        'address' => $resident->address,
        'purpose' => 'School enrollment',
        'residing_since' => '2000-01',
    ])->assertOk()
        ->assertJsonPath('certificate.resident_id', $resident->id)
        ->assertJsonPath('certificate.resident_name', 'Ana Reyes');

    expect(DocumentRequest::query()->sole()->resident_id)->toBe($resident->id);
});

it('rejects clearance issuance for a linked resident who is not in good standing', function () {
    Storage::fake('public');
    $user = User::factory()->assignedOperations()->create();
    $resident = Resident::factory()->create(['is_in_good_standing' => false]);

    $this->actingAs($user)->postJson(route('staff.issued-certificates.store'), [
        'resident_id' => $resident->id,
        'certificate_type' => CertificateType::BarangayClearance->value,
        'resident_name' => $resident->full_name,
        'address' => $resident->address,
    ])->assertUnprocessable()
        ->assertJsonPath('message', 'Resident is not in good standing.');

    expect(IssuedCertificate::query()->count())->toBe(0)
        ->and(DocumentRequest::query()->count())->toBe(0);
});

it('rejects a second First Time Jobseeker certificate for the same linked resident', function () {
    Storage::fake('public');
    $user = User::factory()->assignedOperations()->create();
    $resident = Resident::factory()->create();
    IssuedCertificate::query()->create([
        'resident_id' => $resident->id,
        'certificate_number' => 'CERT-2026-FIRST',
        'verification_code' => 'FIRSTJOBSEEKER1',
        'certificate_type' => CertificateType::FirstTimeJobseeker->value,
        'resident_name' => $resident->full_name,
        'issued_at' => now(),
    ]);

    $this->actingAs($user)->postJson(route('staff.issued-certificates.store'), [
        'resident_id' => $resident->id,
        'certificate_type' => CertificateType::FirstTimeJobseeker->value,
        'resident_name' => $resident->full_name,
        'address' => $resident->address,
    ])->assertUnprocessable()
        ->assertJsonPath('message', 'A First Time Jobseeker certificate has already been issued to this resident.');

    expect(IssuedCertificate::query()->count())->toBe(1);
});

it('rejects an unsupported manual certificate type', function () {
    $user = User::factory()->assignedOperations()->create();

    $this->actingAs($user)->postJson(route('staff.issued-certificates.store'), [
        'certificate_type' => 'Fake Clearance',
        'resident_name' => 'Ana Reyes',
    ])->assertUnprocessable()
        ->assertJsonValidationErrors('certificate_type');

    expect(IssuedCertificate::query()->count())->toBe(0);
});

it('does not issue an online request before it is ready for release', function () {
    Storage::fake('public');
    $user = User::factory()->assignedOperations()->create();
    $documentRequest = DocumentRequest::query()->create([
        'reference_code' => 'REQ-2026-NOTREADY',
        'document_type' => CertificateType::BarangayClearance->value,
        'full_name' => 'Juan Dela Cruz',
        'address' => 'Anabu I-G, Imus City',
        'status' => 'processing',
    ]);

    $this->actingAs($user)
        ->postJson(route('staff.document-requests.issue', $documentRequest))
        ->assertUnprocessable()
        ->assertJsonPath('message', 'This request is not ready for release yet. On the Certificates board, use "Mark ready" (or set its status to Ready for Release), then issue it.');

    expect(IssuedCertificate::query()->count())->toBe(0);
    expect($documentRequest->fresh()->status)->toBe('processing');
    Storage::disk('public')->assertDirectoryEmpty('qrcodes');
});

it('returns 409 and keeps one certificate when the same request is issued twice', function () {
    Storage::fake('public');
    $user = User::factory()->assignedOperations()->create();
    $documentRequest = DocumentRequest::query()->create([
        'reference_code' => 'REQ-2026-DUPLICATE',
        'document_type' => CertificateType::BarangayClearance->value,
        'full_name' => 'Juan Dela Cruz',
        'address' => 'Anabu I-G, Imus City',
        'purpose' => 'Employment',
        'status' => 'ready_for_release',
    ]);

    $this->actingAs($user)
        ->postJson(route('staff.document-requests.issue', $documentRequest))
        ->assertOk();
    $firstCertificate = IssuedCertificate::query()->sole();

    $this->actingAs($user)
        ->postJson(route('staff.document-requests.issue', $documentRequest))
        ->assertConflict()
        ->assertJsonPath('message', 'A certificate has already been issued for this request.');

    expect(IssuedCertificate::query()->count())->toBe(1);
    expect(IssuedCertificate::query()->sole()->is($firstCertificate))->toBeTrue();
});

it('rolls back issuance and request release when the QR file cannot be saved', function () {
    $disk = mock(Filesystem::class);
    $disk->shouldReceive('put')->once()->andReturnFalse();
    $disk->shouldReceive('delete')->once()->andReturnTrue();
    $filesystem = mock(FilesystemManager::class);
    $filesystem->shouldReceive('disk')->twice()->with('public')->andReturn($disk);
    $this->app->instance(FilesystemManager::class, $filesystem);
    $user = User::factory()->assignedOperations()->create();
    $documentRequest = DocumentRequest::query()->create([
        'reference_code' => 'REQ-2026-QRFAIL',
        'document_type' => CertificateType::BarangayClearance->value,
        'full_name' => 'Juan Dela Cruz',
        'address' => 'Anabu I-G, Imus City',
        'purpose' => 'Employment',
        'status' => 'ready_for_release',
    ]);

    $this->actingAs($user)
        ->postJson(route('staff.document-requests.issue', $documentRequest))
        ->assertInternalServerError()
        ->assertJsonPath('message', 'The certificate QR code could not be generated. No certificate was issued.');

    expect(IssuedCertificate::query()->count())->toBe(0);
    expect($documentRequest->fresh()->status)->toBe('ready_for_release');
});

it('renders the matching print template for every certificate type', function (
    CertificateType $certificateType,
    int $fee,
    string $expectedView,
) {
    $user = User::factory()->assignedOperations()->create();
    $certificate = IssuedCertificate::query()->create([
        'certificate_number' => 'CERT-'.Str::upper(Str::random(12)),
        'verification_code' => Str::upper(Str::random(16)),
        'certificate_type' => $certificateType->value,
        'resident_name' => 'Maria Santos',
        'purpose' => 'Employment requirement',
        'amount_paid' => $fee,
        'issued_at' => now(),
        'issued_by' => 'Records Officer',
        'qr_code_path' => '/storage/qrcodes/test.svg',
        'photo_path' => 'certificate-photos/test.jpg',
        'resident_snapshot' => completeCertificateSnapshot(['full_name' => 'Maria Santos']),
        'template_version' => CertificateDocument::TEMPLATE_VERSION,
    ]);
    certificateWithQrFile($certificate);

    $response = $this->actingAs($user)
        ->get(route('staff.issued-certificates.print', $certificate))
        ->assertOk()
        ->assertSee('Back to certificates')->assertViewIs($expectedView)
        ->assertSeeText('Maria Santos');

    $response->assertSee('OFFICE OF THE SANGGUNIANG BARANGAY')->assertSee('City of Imus footer logo')
        ->assertSee('src="data:image/svg+xml;base64,'.base64_encode(FAKE_QR_SVG).'"', false)->assertDontSeeText($certificate->verification_code);

    if ($certificateType === CertificateType::BarangayId) {
        $response->assertSeeText($certificate->certificate_number)
            ->assertSeeText('BARANGAY RESIDENT IDENTIFICATION CARD')
            ->assertSeeText('Valid Until:')
            ->assertSeeText('Scan QR code to verify')
            ->assertSee('size: 85.6mm 54mm', false);
    } else {
        $response->assertDontSeeText($certificate->certificate_number)->assertDontSeeText('Certificate No.:');
    }
})->with('certificate types');

it('publicly verifies a real code through HTML and JSON regardless of letter case', function () {
    $certificate = IssuedCertificate::query()->create([
        'certificate_number' => 'CERT-2026-VERIFY',
        'verification_code' => 'VALIDVERIFYCODE1',
        'certificate_type' => CertificateType::BarangayClearance->value,
        'resident_name' => 'Maria Santos',
        'purpose' => 'Employment',
        'amount_paid' => 50,
        'issued_at' => now(),
        'issued_by' => 'Records Officer',
    ]);

    $this->get(route('certificate.verify', strtolower($certificate->verification_code)))
        ->assertOk()
        ->assertViewIs('certificate.verify')
        ->assertSeeText('Authentic Barangay Document')
        ->assertSeeText('CERT-2026-VERIFY')
        ->assertSeeText('M. S.')
        ->assertDontSeeText('Maria Santos')
        ->assertDontSeeText('Records Officer');
    $this->getJson(route('certificate.verify', strtolower($certificate->verification_code)))
        ->assertOk()
        ->assertJsonPath('certificate.certificate_number', 'CERT-2026-VERIFY')
        ->assertJsonPath('certificate.holder_initials', 'M. S.')
        ->assertJsonMissingPath('certificate.resident_name')
        ->assertJsonMissingPath('certificate.issued_by');
});

it('returns 404 for an unknown public verification code', function () {
    $this->getJson(route('certificate.verify', 'UNKNOWNCODE'))
        ->assertNotFound();
});

it('escapes resident-provided content on public verification and print pages', function () {
    $user = User::factory()->assignedOperations()->create();
    $dangerousName = "<script>alert('xss')</script>";
    $certificate = IssuedCertificate::query()->create([
        'certificate_number' => 'CERT-2026-ESCAPE',
        'verification_code' => 'ESCAPEVERIFYCODE',
        'certificate_type' => CertificateType::BarangayClearance->value,
        'resident_name' => $dangerousName,
        'purpose' => $dangerousName,
        'amount_paid' => 50,
        'issued_at' => now(),
        'resident_snapshot' => ['full_name' => $dangerousName, 'address' => $dangerousName],
    ]);

    $this->get(route('certificate.verify', $certificate->verification_code))
        ->assertOk()
        ->assertSee('&lt;.', false)
        ->assertDontSee($dangerousName, false);
    $this->actingAs($user)
        ->get(route('staff.issued-certificates.print', $certificate))
        ->assertOk()
        ->assertSee('&lt;script&gt;', false)
        ->assertDontSee($dangerousName, false);
});

it('forbids view-only accounts from listing printing or issuing certificates', function () {
    $viewer = User::factory()->assignedOperations()->create(['role' => 'viewer']);
    $request = DocumentRequest::query()->create([
        'reference_code' => 'REQ-PERM-001', 'document_type' => CertificateType::BarangayClearance->value,
        'full_name' => 'Juan Dela Cruz', 'address' => 'Anabu I-G', 'status' => 'ready_for_release',
    ]);
    $certificate = IssuedCertificate::query()->create([
        'certificate_number' => 'CERT-PERM-001', 'verification_code' => 'VERIFY-PERM-001',
        'certificate_type' => CertificateType::BarangayClearance->value,
        'resident_name' => 'Juan Dela Cruz', 'issued_at' => now(),
    ]);

    $this->actingAs($viewer)->getJson(route('staff.issued-certificates.index'))->assertForbidden();
    $this->get(route('staff.issued-certificates.print', $certificate))->assertForbidden();
    $this->postJson(route('staff.issued-certificates.store'))->assertForbidden();
    $this->postJson(route('staff.document-requests.issue', $request))->assertForbidden();
    $this->assertDatabaseCount('issued_certificates', 1);
    expect($request->fresh()->status)->toBe('ready_for_release');
});

it('paginates issued certificate history and filters it by search, type, source and date', function () {
    $user = User::factory()->assignedOperations()->create();
    $online = DocumentRequest::query()->create(['reference_code' => 'REQ-ONLINE-1', 'document_type' => CertificateType::CertificateOfResidency->value, 'full_name' => 'Online Resident', 'address' => 'Anabu I-G', 'status' => 'released', 'source' => 'online']);
    foreach (range(1, 12) as $number) {
        IssuedCertificate::query()->create([
            'certificate_number' => sprintf('CERT-2026-%04d', $number),
            'verification_code' => sprintf('VERIFYCODE%06d', $number),
            'certificate_type' => CertificateType::BarangayClearance->value,
            'resident_name' => "Walk-in Resident {$number}",
            'amount_paid' => 25,
            'issued_at' => '2026-09-01 09:00:00',
            'issued_by' => 'Records Officer',
        ]);
    }
    IssuedCertificate::query()->create([
        'document_request_id' => $online->id,
        'certificate_number' => 'CERT-2026-ONLINE',
        'verification_code' => 'VERIFYONLINECODE',
        'certificate_type' => CertificateType::CertificateOfResidency->value,
        'resident_name' => 'Online Resident',
        'amount_paid' => 25,
        'issued_at' => '2026-10-05 09:00:00',
        'issued_by' => 'Records Officer',
    ]);

    $this->actingAs($user)->getJson(route('staff.issued-certificates.index'))
        ->assertOk()->assertJsonPath('total', 13)->assertJsonPath('per_page', 10)->assertJsonCount(10, 'data')->assertJsonPath('last_page', 2)
        ->assertJsonPath('data.0.certificate_number', 'CERT-2026-ONLINE');
    $this->getJson(route('staff.issued-certificates.index', ['page' => 2]))->assertJsonCount(3, 'data');
    $this->getJson(route('staff.issued-certificates.index', ['search' => 'Walk-in Resident 12']))->assertJsonPath('total', 1);
    $this->getJson(route('staff.issued-certificates.index', ['certificate_type' => CertificateType::CertificateOfResidency->value]))->assertJsonPath('total', 1);
    $this->getJson(route('staff.issued-certificates.index', ['source' => 'online']))->assertJsonPath('total', 1)->assertJsonPath('data.0.source', 'online');
    $this->getJson(route('staff.issued-certificates.index', ['source' => 'onsite']))->assertJsonPath('total', 12);
    $this->getJson(route('staff.issued-certificates.index', ['date_from' => '2026-10-01', 'date_to' => '2026-10-31']))->assertJsonPath('total', 1);
    $this->getJson(route('staff.issued-certificates.index', ['source' => 'mail', 'date_from' => '2026-10-31', 'date_to' => '2026-10-01']))->assertJsonValidationErrors(['source', 'date_to']);
});

test('a certificate whose QR code file is missing is not printed blank: staff are told, without paths, and the record is unchanged', function () {
    Storage::fake('public');
    $certificate = IssuedCertificate::query()->create([
        'certificate_number' => 'CERT-2026-NOQRFILE', 'verification_code' => 'NOQRFILEVERIFY01', 'certificate_type' => CertificateType::BusinessClearance->value,
        'resident_name' => 'Maria Santos', 'purpose' => 'Business permit', 'amount_paid' => 200, 'issued_at' => now(),
        'qr_code_path' => '/storage/qrcodes/CERT-2026-NOQRFILE.svg', 'resident_snapshot' => completeCertificateSnapshot(['full_name' => 'Maria Santos']),
        'template_version' => CertificateDocument::TEMPLATE_VERSION,
    ]);
    $before = $certificate->fresh()->getAttributes();

    $response = $this->actingAs(User::factory()->assignedOperations()->create())->get(route('staff.issued-certificates.print', $certificate))
        ->assertConflict()->assertSeeText("This certificate's QR code is missing")->assertSeeText('Ask the system administrator to restore the QR code file from a backup')
        ->assertSeeText('CERT-2026-NOQRFILE')->assertDontSee('Certificate authenticity QR code')->assertDontSee('<img', false);
    expect($response->getContent())->not->toContain('qrcodes')->not->toContain('/storage')->not->toContain('storage/')->not->toContain(base_path())->not->toContain('NOQRFILEVERIFY01');

    expect($certificate->fresh()->getAttributes())->toBe($before);
    Storage::disk('public')->assertDirectoryEmpty('qrcodes');
    $this->get(route('certificate.verify', $certificate->verification_code))->assertOk()->assertSee('data-result="authentic"', false);
});

test('the QR code storage path is read from every recorded form and never leaves the QR folder', function (?string $recorded, ?string $expected) {
    expect((new IssuedCertificate(['qr_code_path' => $recorded]))->qrStoragePath())->toBe($expected);
})->with([
    'relative URL' => ['/storage/qrcodes/CERT-2026-A.svg', 'qrcodes/CERT-2026-A.svg'],
    'disk path' => ['qrcodes/CERT-2026-B.svg', 'qrcodes/CERT-2026-B.svg'],
    'absolute URL' => ['http://localhost:8000/storage/qrcodes/CERT-2026-C.svg', 'qrcodes/CERT-2026-C.svg'],
    'outside the QR folder' => ['/storage/../.env', null],
    'traversal inside' => ['/storage/qrcodes/../../.env', null],
    'none' => [null, null],
]);
