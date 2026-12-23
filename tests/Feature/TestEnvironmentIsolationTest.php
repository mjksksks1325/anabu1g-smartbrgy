<?php

use Symfony\Component\Process\Process;

test('feature tests isolate database sessions and logging when the terminal exports application settings', function () {
    $process = new Process([
        PHP_BINARY,
        base_path('vendor/pestphp/pest/bin/pest'),
        'tests/Feature/ExampleTest.php',
        'tests/Feature/NewResidentApprovalTest.php',
        'tests/Feature/TestLoggingIsolationTest.php',
        '--filter=returns a successful response|registration groups details into accessible sections|the test suite never writes to the application log',
        '--compact',
    ], base_path(), [
        'APP_ENV' => 'local',
        'DB_CONNECTION' => 'mysql',
        'DB_DATABASE' => 'test-isolation-canary',
        'DB_URL' => 'mysql://unused:unused@127.0.0.1:1/test-isolation-canary',
        'SESSION_DRIVER' => 'database',
        'CACHE_STORE' => 'database',
        'LOG_CHANNEL' => 'single',
        'MAIL_MAILER' => 'smtp',
        'QUEUE_CONNECTION' => 'database',
    ]);

    $process->run();

    expect($process->getExitCode())->toBe(0, $process->getOutput().$process->getErrorOutput());
});
