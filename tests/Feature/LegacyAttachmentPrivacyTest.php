<?php

use App\Models\DocumentRequest;
use App\Models\User;
use Illuminate\Support\Facades\Storage;

test('legacy attachment dry run reports exposed files without changing references or files', function () {
    Storage::fake('local');
    Storage::fake('public');
    Storage::disk('public')->put('document-request-attachments/legacy.txt', 'Private legacy attachment');

    $this->artisan('security:privatize-attachments')->assertFailed();

    Storage::disk('public')->assertExists('document-request-attachments/legacy.txt');
    expect(Storage::disk('local')->allFiles())->toBeEmpty();
});

test('verified private copies replace legacy public references and retain authenticated access', function () {
    Storage::fake('local');
    Storage::fake('public');
    $source = 'document-request-attachments/legacy.txt';
    Storage::disk('public')->put($source, 'Private legacy attachment');
    $request = DocumentRequest::create(['reference_code' => 'REQ-LEGACY-PRIVATE', 'document_type' => 'Barangay Clearance', 'full_name' => 'Test Resident', 'address' => 'Test address', 'attachment_path' => '/storage/'.$source]);

    $this->artisan('security:privatize-attachments', ['--apply' => true])->assertSuccessful();

    Storage::disk('public')->assertMissing($source);
    expect(Storage::disk('local')->get($request->fresh()->private_attachment_path))->toBe('Private legacy attachment');
    expect($request->fresh()->getRawOriginal('attachment_path'))->toBeNull();
    expect($request->fresh()->attachment_path)->toBe(route('staff.document-requests.attachment', $request));
    $this->getJson(route('staff.document-requests.attachment', $request))->assertUnauthorized();
    $this->actingAs(User::factory()->assignedOperations()->create())->get(route('staff.document-requests.attachment', $request))->assertOk()->assertDownload();
    $this->artisan('security:privatize-attachments', ['--apply' => true])->assertSuccessful();
});

test('orphaned legacy public attachments are preserved privately instead of discarded', function () {
    Storage::fake('local');
    Storage::fake('public');
    Storage::disk('public')->put('document-request-attachments/orphan.jpg', 'Original bytes');

    $this->artisan('security:privatize-attachments', ['--apply' => true])->assertSuccessful();

    expect(Storage::disk('local')->get('legacy-public-attachments/document-request-attachments/orphan.jpg'))->toBe('Original bytes');
    Storage::disk('public')->assertMissing('document-request-attachments/orphan.jpg');
});

test('a conflicting private archive prevents removal of the public source', function () {
    Storage::fake('local');
    Storage::fake('public');
    $source = 'document-request-attachments/conflict.jpg';
    Storage::disk('public')->put($source, 'Original bytes');
    Storage::disk('local')->put('legacy-public-attachments/'.$source, 'Different bytes');

    $this->artisan('security:privatize-attachments', ['--apply' => true])->assertFailed();

    expect(Storage::disk('public')->get($source))->toBe('Original bytes');
    expect(Storage::disk('local')->get('legacy-public-attachments/'.$source))->toBe('Different bytes');
});
