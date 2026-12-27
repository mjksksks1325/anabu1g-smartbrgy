<?php

use App\Actions\Fortify\ResetUserPassword;
use App\Livewire\Settings\Security;
use App\Models\User;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Hash;
use Livewire\Livewire;

test('a password reset revokes an already authenticated session on its next request', function (string $guard, string $loginRoute, string $protectedRoute) {
    $user = $guard === 'resident'
        ? User::factory()->resident()->create()
        : User::factory()->create(['role' => 'staff', 'staff_permissions' => ['records.view']]);
    $this->post(route($loginRoute), ['email' => $user->email, 'password' => 'password']);
    $this->getJson(route($protectedRoute))->assertOk();

    app(ResetUserPassword::class)->reset($user->fresh(), ['password' => 'Replacement-Password-2026.', 'password_confirmation' => 'Replacement-Password-2026.']);
    Auth::forgetGuards();

    $this->getJson(route($protectedRoute))->assertUnauthorized();
    $this->assertGuest($guard);
    expect(Hash::check('Replacement-Password-2026.', $user->fresh()->password))->toBeTrue();
    $this->assertDatabaseHas('administrative_audits', ['user_id' => $user->id, 'action' => 'auth.session-revoked']);
})->with([
    'staff session' => ['web', 'login.store', 'staff.residents.index'],
    'resident session' => ['resident', 'portal.login.store', 'portal.dashboard'],
]);

test('revoking the resident session preserves a different staff account signed into the same browser', function () {
    $staff = User::factory()->create(['role' => 'staff', 'staff_permissions' => ['records.view']]);
    $resident = User::factory()->resident()->create();
    $this->post(route('login.store'), ['email' => $staff->email, 'password' => 'password']);
    $this->post(route('portal.login.store'), ['email' => $resident->email, 'password' => 'password']);

    app(ResetUserPassword::class)->reset($resident->fresh(), ['password' => 'Replacement-Password-2026.', 'password_confirmation' => 'Replacement-Password-2026.']);
    Auth::forgetGuards();

    $this->getJson(route('staff.residents.index'))->assertOk();
    $this->assertAuthenticatedAs($staff, 'web');
    $this->getJson(route('portal.dashboard'))->assertUnauthorized();
});

test('legacy sessions without a password fingerprint require a fresh login', function () {
    $staff = User::factory()->create(['role' => 'staff', 'staff_permissions' => ['records.view']]);
    $this->post(route('login.store'), ['email' => $staff->email, 'password' => 'password']);
    session()->forget('password_hash_web');

    $this->getJson(route('staff.residents.index'))->assertUnauthorized();
});

test('a validated password change keeps the current session and rejects its old password fingerprint', function () {
    $staff = User::factory()->create(['role' => 'staff', 'staff_permissions' => ['records.view']]);
    $this->post(route('login.store'), ['email' => $staff->email, 'password' => 'password']);
    $oldProof = session('password_hash_web');

    Livewire::test(Security::class)
        ->set('current_password', 'password')
        ->set('password', 'Replacement-Password-2026.')
        ->set('password_confirmation', 'Replacement-Password-2026.')
        ->call('updatePassword')->assertHasNoErrors();

    $this->getJson(route('staff.residents.index'))->assertOk();
    expect($staff->fresh()->remember_token)->not->toBeNull();
    $this->withSession(['password_hash_web' => $oldProof])->getJson(route('staff.residents.index'))->assertUnauthorized();
});
