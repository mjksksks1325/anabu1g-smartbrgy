<?php

namespace App\Console\Commands;

use Illuminate\Console\Attributes\Description;
use Illuminate\Console\Attributes\Signature;
use Illuminate\Console\Command;
use Illuminate\Contracts\Config\Repository;
use Illuminate\Support\Facades\DB;
use Throwable;

#[Signature('security:initialize-key')]
#[Description('Preserve an existing APP_KEY; initialize a missing key only for an empty local installation')]
class InitializeApplicationKey extends Command
{
    /**
     * Execute the console command.
     */
    public function handle(): int
    {
        if ((string) config('app.key') !== '') {
            $this->info('Existing application key retained.');

            return self::SUCCESS;
        }
        if (app()->isProduction()) {
            $this->error('Provision or restore the original production key securely. This command never generates a production replacement.');

            return self::FAILURE;
        }
        try {
            $connection = DB::connection();
            $database = $connection->getDatabaseName();
            $newSqliteFile = $connection->getDriverName() === 'sqlite' && $database !== ':memory:' && ! file_exists($database);
            if (! $newSqliteFile && $connection->getSchemaBuilder()->getTableListing() !== []) {
                $this->error('Existing database detected. Restore its original APP_KEY; automatic replacement would make encrypted data unreadable.');

                return self::FAILURE;
            }
        } catch (Throwable) {
            $this->error('Database freshness could not be verified. Configure the database or restore the original key before continuing.');

            return self::FAILURE;
        }
        $exit = $this->call('key:generate', ['--no-interaction' => true]);
        $generatedKey = $this->laravel->make(Repository::class)->get('app.key');

        return $exit === self::SUCCESS && is_string($generatedKey) && $generatedKey !== '' ? self::SUCCESS : self::FAILURE;
    }
}
