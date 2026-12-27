<?php

use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;

test('setup retains an existing encryption key without modifying the environment file', function () {
    Storage::fake('local');
    Storage::disk('local')->put('environment/.env', "APP_KEY=existing-test-key\n");
    $this->app->useEnvironmentPath(Storage::disk('local')->path('environment'));
    config(['app.key' => 'existing-test-key']);

    $this->artisan('security:initialize-key')->expectsOutput('Existing application key retained.')->assertSuccessful();

    expect(Storage::disk('local')->get('environment/.env'))->toBe("APP_KEY=existing-test-key\n");
    expect(config('app.key'))->toBe('existing-test-key');
});

test('setup refuses to replace a missing key when database tables already exist', function () {
    Storage::fake('local');
    Storage::disk('local')->put('environment/.env', "APP_KEY=\n");
    $this->app->useEnvironmentPath(Storage::disk('local')->path('environment'));
    config(['app.key' => '']);

    $this->artisan('security:initialize-key')->expectsOutput('Existing database detected. Restore its original APP_KEY; automatic replacement would make encrypted data unreadable.')->assertFailed();

    expect(Storage::disk('local')->get('environment/.env'))->toBe("APP_KEY=\n");
});

test('setup initializes a fresh local key only in an isolated environment and new database', function () {
    Storage::fake('local');
    Storage::disk('local')->put('environment/.env', "APP_KEY=\n");
    $this->app->useEnvironmentPath(Storage::disk('local')->path('environment'));
    $default = config('database.default');
    $originalKey = config('app.key');
    config(['app.key' => '', 'database.default' => 'key_initialization', 'database.connections.key_initialization' => [
        ...config('database.connections.sqlite'), 'database' => Storage::disk('local')->path('fresh.sqlite'),
    ]]);

    try {
        expect(Artisan::call('security:initialize-key'))->toBe(0);
        expect(config('app.key'))->toStartWith('base64:');
        expect(Storage::disk('local')->get('environment/.env'))->toBe('APP_KEY='.config('app.key')."\n");
    } finally {
        config(['database.default' => $default, 'app.key' => $originalKey]);
        DB::purge('key_initialization');
    }
});

test('setup never generates a missing production key automatically', function () {
    config(['app.key' => '']);
    $this->app['env'] = 'production';

    $this->artisan('security:initialize-key')->assertFailed();
});
