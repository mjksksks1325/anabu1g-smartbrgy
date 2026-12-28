<?php

use App\Actions\AssessMysqlGrants;
use Illuminate\Support\Facades\Artisan;

test('database grants assessment distinguishes schema isolation from production runtime privileges', function (array $grants, string $database, bool $isolated, bool $runtime) {
    expect((new AssessMysqlGrants)->handle($grants, $database))->toBe([
        'schema_isolated' => $isolated, 'runtime_dml_only' => $runtime,
    ]);
})->with([
    'runtime account' => [["GRANT USAGE ON *.* TO 'app'@'localhost'", "GRANT SELECT, INSERT, UPDATE, DELETE ON `barangay`.* TO 'app'@'localhost'"], 'barangay', true, true],
    'migration account' => [["GRANT ALL PRIVILEGES ON `barangay`.* TO 'app'@'localhost'"], 'barangay', true, false],
    'global administrator' => [["GRANT ALL PRIVILEGES ON *.* TO 'root'@'localhost'"], 'barangay', false, false],
    'other database' => [["GRANT SELECT ON `other`.* TO 'app'@'localhost'"], 'barangay', false, false],
    'grant delegation' => [["GRANT SELECT ON `barangay`.* TO 'app'@'localhost' WITH GRANT OPTION"], 'barangay', false, false],
    'role needs manual review' => [["GRANT `runtime_role`@`%` TO 'app'@'localhost'"], 'barangay', false, false],
    'unknown grant' => [['unexpected'], 'barangay', false, false],
    'missing grants' => [[], 'barangay', false, false],
    'escaped database pattern' => [["GRANT SELECT ON `barangay\\_data`.* TO 'app'@'localhost'"], 'barangay_data', true, true],
    'unescaped wildcard database' => [["GRANT SELECT ON `barangay_data`.* TO 'app'@'localhost'"], 'barangay_data', false, false],
]);

test('unsupported database security inspection fails closed without printing connection secrets', function () {
    config(['database.connections.sqlite.password' => 'private-connection-secret']);

    expect(Artisan::call('security:database', ['--json' => true]))->toBe(1);

    expect(json_decode(Artisan::output(), true)['checks']['supported_database'])->toBeFalse();
    expect(Artisan::output())->not->toContain('private-connection-secret');
});
