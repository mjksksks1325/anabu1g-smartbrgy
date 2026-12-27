<?php

use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Vite;

test('the local security check verifies controls without exposing secret configuration values', function () {
    $exit = Artisan::call('security:check', ['--json' => true]);
    $output = Artisan::output();
    $report = json_decode($output, true, 512, JSON_THROW_ON_ERROR);

    expect($exit)->toBe(0);
    expect($report['failed'])->toBe(0);
    expect($report['profile'])->toBe('local');
    expect($output)->not->toContain(config('app.key'));
    expect($report['manual_checks'])->not->toBeEmpty();
});

test('the production check rejects local debug HTTP cookies and an unconfigured deployment origin', function () {
    config(['app.debug' => true, 'app.url' => 'http://localhost', 'session.secure' => false]);

    expect(Artisan::call('security:check', ['--production' => true, '--json' => true]))->toBe(1);
    $checks = collect(json_decode(Artisan::output(), true, 512, JSON_THROW_ON_ERROR)['checks'])->keyBy('check');

    expect($checks['production_environment']['status'])->toBe('fail');
    expect($checks['debug_disabled']['status'])->toBe('fail');
    expect($checks['https_origin']['status'])->toBe('fail');
    expect($checks['secure_cookies']['status'])->toBe('fail');
});

test('the production profile can pass automatic checks while explicitly retaining manual launch checks', function () {
    $hotFile = Vite::hotFile();
    Vite::useHotFile(sys_get_temp_dir().'/anabu-security-no-hot-file');
    $this->app['env'] = 'production';
    config(['app.debug' => false, 'app.url' => 'https://barangay.example.test', 'session.secure' => true, 'access.privileged_two_factor' => true]);

    try {
        expect(Artisan::call('security:check', ['--json' => true]))->toBe(0);
        $report = json_decode(Artisan::output(), true, 512, JSON_THROW_ON_ERROR);
        expect($report['profile'])->toBe('production');
        expect($report['manual_checks'])->not->toBeEmpty();
    } finally {
        Vite::useHotFile($hotFile);
    }
});

test('the security check rejects wildcard CORS and broken session encryption', function () {
    config(['cors.allowed_origins' => ['*'], 'session.encrypt' => false]);

    expect(Artisan::call('security:check', ['--json' => true]))->toBe(1);
    $checks = collect(json_decode(Artisan::output(), true, 512, JSON_THROW_ON_ERROR)['checks'])->keyBy('check');
    expect($checks['cors_origins']['status'])->toBe('fail');
    expect($checks['session_encryption']['status'])->toBe('fail');
});

test('the security check rejects putting the private disk directly in the public document root', function () {
    config(['filesystems.disks.local.root' => public_path()]);

    expect(Artisan::call('security:check', ['--json' => true]))->toBe(1);
    $checks = collect(json_decode(Artisan::output(), true, 512, JSON_THROW_ON_ERROR)['checks'])->keyBy('check');
    expect($checks['private_upload_storage']['status'])->toBe('fail');
});
