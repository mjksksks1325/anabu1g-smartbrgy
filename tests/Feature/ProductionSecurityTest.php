<?php

use Illuminate\Support\Facades\Route;

test('production redirects safe HTTP requests to the canonical HTTPS origin without trusting the Host header', function () {
    config(['app.url' => 'https://barangay.example.test']);
    $this->app['env'] = 'production';

    $this->get('http://attacker.example/portal?service=clearance')
        ->assertStatus(308)->assertRedirect('https://barangay.example.test/portal?service=clearance')
        ->assertHeader('X-Content-Type-Options', 'nosniff');
});

test('production refuses insecure writes and still supports a private HTTP health check', function () {
    config(['app.url' => 'https://barangay.example.test']);
    $this->app['env'] = 'production';

    $this->postJson('http://localhost/portal/login', ['email' => 'test@example.test', 'password' => 'not-sent-securely'])
        ->assertBadRequest()->assertJsonPath('message', 'Use HTTPS to access this service.');
    $this->get('http://localhost/up')->assertOk();
});

test('production requests fail closed when the canonical HTTPS URL has not been configured', function () {
    config(['app.url' => 'http://localhost']);
    $this->app['env'] = 'production';

    $this->getJson('http://localhost/portal')->assertServiceUnavailable();
});

test('the local HTTP portal continues working without an HTTPS redirect', function () {
    $this->get('http://localhost/portal')->assertOk();
});

test('web writes require a valid CSRF token outside the testing bypass', function () {
    Route::middleware('web')->post('/__csrf-protection-review', fn () => response()->json(['saved' => true]));
    config(['app.url' => 'https://barangay.example.test']);
    $this->withSession(['_token' => 'fixed-csrf-review-token']);
    $this->app['env'] = 'production';

    $this->postJson('https://localhost/__csrf-protection-review', [])->assertStatus(419);
    $this->postJson('https://localhost/__csrf-protection-review', ['_token' => 'fixed-csrf-review-token'])->assertOk()->assertJsonPath('saved', true);
});

test('CORS does not allow foreign browser origins and permits only an explicitly configured origin', function () {
    Route::middleware('api')->get('/api/__cors-review', fn () => response()->json(['ok' => true]));

    $this->withHeader('Origin', 'https://untrusted.example')->getJson('/api/__cors-review')
        ->assertOk()->assertHeaderMissing('Access-Control-Allow-Origin');
    config(['cors.allowed_origins' => ['https://trusted.example']]);
    $this->withHeader('Origin', 'https://trusted.example')->getJson('/api/__cors-review')
        ->assertOk()->assertHeader('Access-Control-Allow-Origin', 'https://trusted.example')
        ->assertHeaderMissing('Access-Control-Allow-Credentials');
});

test('production configuration forces debug off and encrypted HTTPS only session cookies', function () {
    $names = ['APP_ENV', 'APP_DEBUG', 'SESSION_SECURE_COOKIE', 'SESSION_ENCRYPT'];
    $before = [];
    foreach ($names as $name) {
        $before[$name] = $_SERVER[$name] ?? null;
    }

    try {
        $_SERVER['APP_ENV'] = 'production';
        $_SERVER['APP_DEBUG'] = 'true';
        $_SERVER['SESSION_SECURE_COOKIE'] = 'false';
        $_SERVER['SESSION_ENCRYPT'] = 'false';
        $appConfig = require config_path('app.php');
        $sessionConfig = require config_path('session.php');

        expect($appConfig['debug'])->toBeFalse();
        expect($sessionConfig['secure'])->toBeTrue();
        expect($sessionConfig['encrypt'])->toBeTrue();
        expect($sessionConfig['http_only'])->toBeTrue();
    } finally {
        foreach ($before as $name => $value) {
            if ($value === null) {
                unset($_SERVER[$name]);
            } else {
                $_SERVER[$name] = $value;
            }
        }
    }
});
