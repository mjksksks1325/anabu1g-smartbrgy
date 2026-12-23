<?php

use App\Models\Resident;
use App\Models\User;
use Illuminate\Support\Facades\DB;

dataset('resident export routes', [
    'residents' => ['records.export', 'staff.residents.export', 'admin.residents.export'],
    'voters' => ['voters.export', 'staff.voter-registrations.export', 'admin.voter-registrations.export'],
    'request records' => ['eligibility.export', 'staff.request-records.export', 'admin.request-records.export'],
]);

test('exporters must confirm two-factor setup before downloading personal records', function (string $permission, string $route) {
    config(['access.privileged_two_factor' => true]);
    $user = User::factory()->create(['role' => 'staff', 'staff_permissions' => ['records.view', 'voters.view', 'eligibility.view', $permission]]);

    $this->actingAs($user)->getJson(route($route))
        ->assertForbidden()->assertJsonPath('two_factor_required', true);

    $this->assertDatabaseEmpty('administrative_audits');
})->with('resident export routes');

test('successful exports record the actor and action without copying resident information into the audit', function (string $permission, string $route, string $action) {
    config(['access.privileged_two_factor' => true]);
    $resident = Resident::factory()->create(['first_name' => 'Confidential', 'last_name' => 'Resident']);
    $user = User::factory()->withTwoFactor()->create(['role' => 'staff', 'staff_permissions' => ['records.view', 'voters.view', 'eligibility.view', $permission]]);

    $response = $this->actingAs($user)->get(route($route, ['search' => $resident->full_name]))
        ->assertOk()->assertDownload();

    $audit = DB::table('administrative_audits')->sole();
    expect($audit->action)->toBe($action);
    expect($audit->user_id)->toBe($user->id);
    expect($audit->type)->toBe('security');
    expect(json_encode($audit))->not->toContain($resident->full_name, $resident->address, $resident->contact_number);
    unlink($response->baseResponse->getFile()->getPathname());
})->with('resident export routes');

test('denied export requests do not create successful export audit entries', function (string $permission, string $route) {
    $user = User::factory()->create(['role' => 'staff', 'staff_permissions' => ['records.view', 'voters.view', 'eligibility.view']]);

    $this->actingAs($user)->getJson(route($route))->assertForbidden();

    $this->assertDatabaseEmpty('administrative_audits');
})->with('resident export routes');
