<?php

use App\Models\Household;
use App\Models\Purok;
use App\Models\ResidentRegistrationApplication;
use App\Models\User;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;

test('application identity contact details and email are encrypted without breaking staff search', function (string $term) {
    $details = [...ResidentRegistrationApplication::factory()->raw()['details'], 'first_name' => 'Marisol', 'last_name' => 'Zamora', 'address' => 'Private Lotus Street', 'contact_number' => '+639171234567'];
    $application = ResidentRegistrationApplication::factory()->create(['details' => $details, 'email' => 'private-applicant@example.test']);
    ResidentRegistrationApplication::factory()->create();

    $response = $this->actingAs(User::factory()->superAdmin()->create())
        ->get(route('staff.resident-applications.index', ['search' => $term]))->assertOk();

    $response->assertViewHas('applications', fn ($applications): bool => $applications->total() === 1 && $applications->first()->id === $application->id);
    $stored = DB::table('resident_registration_applications')->where('id', $application->id)->first();
    expect($stored->details)->not->toContain('Marisol', 'Zamora', 'Private Lotus Street', '+639171234567');
    expect(json_decode(Crypt::decryptString($stored->details), true, 512, JSON_THROW_ON_ERROR))->toBe($details);
    expect(Crypt::decryptString($stored->email))->toBe('private-applicant@example.test');
})->with(['Zamora', 'lotus street', '+639171234567', 'private-applicant@example.test']);

test('encrypted application search preserves status filters and pagination', function () {
    $details = [...ResidentRegistrationApplication::factory()->raw()['details'], 'last_name' => 'Searchmatch'];
    ResidentRegistrationApplication::factory()->count(12)->create(['details' => $details, 'status' => 'pending']);
    ResidentRegistrationApplication::factory()->create(['details' => $details, 'status' => 'declined']);

    $this->actingAs(User::factory()->superAdmin()->create())
        ->get(route('staff.resident-applications.index', ['search' => 'Searchmatch', 'status' => 'pending', 'page' => 2]))
        ->assertOk()->assertViewHas('applications', fn ($applications): bool => $applications->total() === 12 && $applications->count() === 2 && $applications->currentPage() === 2);
});

test('household address ciphertext retains address search inside the selected purok and page', function () {
    $purok = Purok::factory()->create();
    $otherPurok = Purok::factory()->create();
    Household::factory()->count(2)->create(['address' => 'Private Lotus Street', 'purok_id' => $purok->id]);
    Household::factory()->create(['address' => 'Private Lotus Street', 'purok_id' => $otherPurok->id]);
    Household::factory()->create(['address' => 'Other address', 'purok_id' => $purok->id]);

    $this->actingAs(User::factory()->assignedOperations()->create())
        ->getJson(route('staff.households.index', ['search' => 'lotus street', 'purok_id' => $purok->id, 'per_page' => 1, 'page' => 2]))
        ->assertOk()->assertJsonPath('total', 2)->assertJsonCount(1, 'data')->assertJsonPath('data.0.address', 'Private Lotus Street');

    $stored = DB::table('households')->where('purok_id', $purok->id)->orderBy('id')->value('address');
    expect($stored)->not->toContain('Private Lotus Street');
    expect(Crypt::decryptString($stored))->toBe('Private Lotus Street');
});

test('unauthorized personnel cannot search encrypted application or household details', function () {
    $user = User::factory()->create(['role' => 'staff', 'staff_permissions' => ['dashboard.view']]);
    $this->actingAs($user)->getJson(route('staff.resident-applications.index', ['search' => 'private']))->assertForbidden();
    $this->getJson(route('staff.households.index', ['search' => 'private']))->assertForbidden();
});

test('private data migration round trips legacy application JSON and household addresses', function () {
    $application = ResidentRegistrationApplication::factory()->create();
    $household = Household::factory()->create(['address' => 'Private legacy street']);
    $details = $application->details;
    $migration = require database_path('migrations/2026_12_28_034537_encrypt_application_details_and_household_addresses.php');

    $migration->down();
    expect(json_decode(DB::table('resident_registration_applications')->where('id', $application->id)->value('details'), true, 512, JSON_THROW_ON_ERROR))->toBe($details);
    expect(DB::table('households')->where('id', $household->id)->value('address'))->toBe('Private legacy street');
    $migration->up();
    $encrypted = DB::table('households')->where('id', $household->id)->value('address');
    $migration->up();

    expect($application->fresh()->details)->toBe($details);
    expect($household->fresh()->address)->toBe('Private legacy street');
    expect(DB::table('households')->where('id', $household->id)->value('address'))->toBe($encrypted);
});
