<?php

use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Process;
use Illuminate\Support\Facades\Storage;

function standbyBash(): string
{
    return PHP_OS_FAMILY === 'Windows' ? 'C:/Program Files/Git/bin/bash.exe' : '/bin/bash';
}

function standbyShellPath(string $path): string
{
    $path = str_replace('\\', '/', $path);
    if (PHP_OS_FAMILY === 'Windows' && preg_match('/^([A-Za-z]):\//', $path, $match)) {
        return '/'.strtolower($match[1]).'/'.substr($path, 3);
    }

    return $path;
}

test('preparing the toolkit defaults to a manifest without files or external actions', function () {
    Storage::fake('local');
    Process::fake();

    expect(Artisan::call('security:prepare-migration', ['--json' => true]))->toBe(0);

    $report = json_decode(Artisan::output(), true);
    expect($report['activated'])->toBeFalse();
    expect($report['items'])->toHaveCount(5);
    expect(Storage::disk('local')->allFiles())->toBe([]);
    Process::assertNothingRan();
});

test('exported preparation files stay private and existing operator changes are never overwritten', function () {
    Storage::fake('local');
    Storage::fake('public');

    expect(Artisan::call('security:prepare-migration', ['--write' => true]))->toBe(0);

    expect(Storage::disk('local')->allFiles('security-standby'))->toHaveCount(7);
    Storage::disk('public')->assertMissing('security-standby/manifest.json');
    Storage::disk('local')->put('security-standby/configuration.example.env', 'OPERATOR_CHANGES');

    expect(Artisan::call('security:prepare-migration', ['--write' => true]))->toBe(1);
    expect(Storage::disk('local')->get('security-standby/configuration.example.env'))->toBe('OPERATOR_CHANGES');
});

test('standby export refuses a local disk under the public document root', function () {
    config(['filesystems.disks.local.root' => public_path('forbidden-toolkit')]);
    Storage::forgetDisk('local');

    expect(Artisan::call('security:prepare-migration', ['--write' => true]))->toBe(1);

    expect(is_file(public_path('forbidden-toolkit/security-standby/manifest.json')))->toBeFalse();
});

test('portable scripts parse and default to standby without invoking operations', function (string $name) {
    $script = resource_path('security-standby/'.$name.'.sh');

    expect(Process::run([standbyBash(), '--noprofile', '--norc', '-n', $script])->successful())->toBeTrue();
    $result = Process::run([standbyBash(), '--noprofile', '--norc', $script]);

    expect($result->successful())->toBeTrue();
    expect($result->output())->toContain('STANDBY:');
})->with(['backup', 'recover', 'offsite-copy', 'aws-access-review', 'host-review']);

test('offsite copying refuses the wrong account before any S3 operation', function () {
    $script = <<<'BASH'
aws() {
    if [[ "$1 $2" = 'sts get-caller-identity' ]]; then echo 111111111111; else echo UNEXPECTED_AWS_CALL; return 1; fi
}
export -f aws
source "$TEST_SCRIPT" --apply
BASH;

    $result = Process::env(['TEST_SCRIPT' => resource_path('security-standby/offsite-copy.sh'), 'EXPECTED_AWS_ACCOUNT_ID' => '222222222222', 'BACKUP_BUCKET' => 'dummy-private-bucket', 'BACKUP_DIR' => '/unused'])->input($script)->run([standbyBash(), '--noprofile', '--norc', '-s']);

    expect($result->failed())->toBeTrue();
    expect($result->errorOutput())->toContain('AWS account mismatch');
    expect($result->output())->not->toContain('UNEXPECTED_AWS_CALL');
});

test('offsite copying refuses a bucket without all public access blocks', function () {
    $script = <<<'BASH'
aws() {
    case "$1 $2" in
        'sts get-caller-identity') echo 111111111111;;
        's3api head-bucket') return 0;;
        's3api get-public-access-block') printf 'True\tTrue\tFalse\tTrue\n';;
        *) echo UNEXPECTED_AWS_CALL; return 1;;
    esac
}
export -f aws
source "$TEST_SCRIPT" --apply
BASH;

    $result = Process::env(['TEST_SCRIPT' => resource_path('security-standby/offsite-copy.sh'), 'EXPECTED_AWS_ACCOUNT_ID' => '111111111111', 'BACKUP_BUCKET' => 'dummy-private-bucket', 'BACKUP_DIR' => '/unused'])->input($script)->run([standbyBash(), '--noprofile', '--norc', '-s']);

    expect($result->failed())->toBeTrue();
    expect($result->errorOutput())->toContain('Block Public Access');
    expect($result->output())->not->toContain('UNEXPECTED_AWS_CALL');
});

test('encrypted backup scripts round trip dummy data and only extract into a new isolated directory', function () {
    Storage::fake('local');
    $disk = Storage::disk('local');
    $project = $disk->path('dummy-project');
    $disk->put('dummy-project/.env', "APP_KEY=dummy-fixture-key\n");
    $disk->put('dummy-project/storage/framework/down', '{}');
    $disk->put('dummy-project/storage/app/private/resident-photos/dummy.txt', 'Dummy private fixture');
    $disk->put('dummy-project/storage/app/private/security-backups/excluded.txt', 'Must not recurse');
    $disk->put('dummy-project/public/hot', 'Must not migrate');
    $disk->put('dummy-project/public/dummy.css', 'body{}');
    $disk->put('defaults.cnf', '[client]');
    $disk->put('test-shell-env', <<<'BASH'
systemctl() { echo inactive; }
mysqldump() { printf '%s\n' '-- MySQL dump' 'SELECT 1;'; }
stat() { if [[ "$1 $2" = '-c %a' ]]; then echo 600; else command stat "$@"; fi; }
BASH);
    $openssl = PHP_OS_FAMILY === 'Windows' ? 'C:/Program Files/Git/usr/bin/openssl.exe' : '/usr/bin/openssl';
    $key = $disk->path('recovery-key.pem');
    $cert = $disk->path('recipient.pem');
    $generated = Process::input("dummy-fixture-passphrase\n")->timeout(60)->run([$openssl, 'req', '-x509', '-newkey', 'rsa:2048', '-keyout', $key, '-out', $cert, '-passout', 'stdin', '-days', '1', '-subj', '/CN=StandbyFixture']);
    expect($generated->successful())->toBeTrue();
    $env = ['PROJECT_DIR' => $project, 'BACKUP_ROOT' => $disk->path('encrypted-backups'),
        'BACKUP_RECIPIENT_CERT' => $cert, 'DB_DEFAULTS_FILE' => $disk->path('defaults.cnf'), 'DB_NAME' => 'dummy_schema',
        'BASH_ENV' => $disk->path('test-shell-env')];

    $env = array_map(standbyShellPath(...), $env);
    $created = Process::env($env)->run([standbyBash(), '--noprofile', '--norc', resource_path('security-standby/backup.sh'), '--apply']);

    expect($created->successful())->toBeTrue($created->errorOutput());
    $snapshots = $disk->directories('encrypted-backups');
    expect($snapshots)->toHaveCount(1);
    $backup = $disk->path($snapshots[0]);
    $restore = $disk->path('isolated-restore');
    $env = array_merge($env, ['BACKUP_DIR' => standbyShellPath($backup), 'RECOVERY_PRIVATE_KEY' => standbyShellPath($key), 'RESTORE_DIR' => standbyShellPath($restore)]);
    $result = Process::env($env)->input("dummy-fixture-passphrase\n")->run([standbyBash(), '--noprofile', '--norc', resource_path('security-standby/recover.sh'), '--verify']);
    expect($result->successful())->toBeTrue($result->errorOutput());
    expect($result->output())->not->toContain('Dummy private fixture', 'APP_KEY=dummy-fixture-key', 'dummy-fixture-passphrase');
    expect(is_dir($restore))->toBeFalse();
    $extracted = Process::env($env)->input("dummy-fixture-passphrase\n")->run([standbyBash(), '--noprofile', '--norc', resource_path('security-standby/recover.sh'), '--extract']);
    expect($extracted->successful())->toBeTrue($extracted->errorOutput());
    expect(file_get_contents($restore.'/environment.env'))->toBe("APP_KEY=dummy-fixture-key\n");
    expect(file_get_contents($restore.'/database.sql'))->toContain('SELECT 1;');
    expect(is_dir($restore.'/public'))->toBeFalse();
    $listing = Process::env(['TEST_ARCHIVE' => standbyShellPath($restore.'/uploads.tar')])->run([standbyBash(), '-c', 'tar -tf "$TEST_ARCHIVE"']);
    expect($listing->successful())->toBeTrue();
    expect($listing->output())->toContain('resident-photos/dummy.txt')->not->toContain('excluded.txt', 'public/hot');
    $archivePath = $backup.'/uploads.tar.cms';
    file_put_contents($archivePath, substr(file_get_contents($archivePath), 0, -20));
    $checksums = '';
    foreach (['database.sql.cms', 'environment.cms', 'uploads.tar.cms'] as $file) {
        $checksums .= hash_file('sha256', $backup.'/'.$file).'  '.$file."\n";
    }
    file_put_contents($backup.'/SHA256SUMS', $checksums);
    $invalid = Process::env($env)->input("dummy-fixture-passphrase\n")->run([standbyBash(), '--noprofile', '--norc', resource_path('security-standby/recover.sh'), '--verify']);
    expect($invalid->failed())->toBeTrue();
    expect($invalid->output())->not->toContain('BACKUP_VERIFIED');
});
