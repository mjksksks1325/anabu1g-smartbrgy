<?php

namespace App\Console\Commands;

use App\Actions\AssessMysqlGrants;
use Illuminate\Console\Attributes\Description;
use Illuminate\Console\Attributes\Signature;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;
use Throwable;

#[Signature('security:database {--production : Require a DML-only runtime database account} {--json : Print redacted checks only}')]
#[Description('Read actual MySQL connection encryption and grants without changing users, privileges or server settings')]
class InspectDatabaseSecurity extends Command
{
    /**
     * Execute the console command.
     */
    public function handle(AssessMysqlGrants $assess): int
    {
        $checks = ['supported_database' => false, 'schema_isolated' => false, 'runtime_dml_only' => false, 'encrypted_or_local_transport' => false];
        try {
            $connection = DB::connection();
            if (in_array($connection->getDriverName(), ['mysql', 'mariadb'], true)) {
                $checks['supported_database'] = true;
                $grants = array_values(array_map(fn (object $row): string => (string) array_values((array) $row)[0], $connection->select('SHOW GRANTS FOR CURRENT_USER')));
                $checks = array_replace($checks, $assess->handle($grants, $connection->getDatabaseName()));
                $ssl = $connection->selectOne("SHOW SESSION STATUS LIKE 'Ssl_cipher'");
                $host = strtolower((string) $connection->getConfig('host'));
                $local = in_array($host, ['localhost', '127.0.0.1', '::1'], true) || (string) $connection->getConfig('unix_socket') !== '';
                $checks['encrypted_or_local_transport'] = $local || (string) ($ssl->Value ?? '') !== '';
            }
        } catch (Throwable) {
            // Raw database errors or grants can expose account details; emit checks only.
        }
        $required = $checks;
        if (! $this->option('production') && ! app()->isProduction()) {
            unset($required['runtime_dml_only']);
        }
        $report = ['healthy' => ! in_array(false, $required, true), 'checks' => $checks,
            'note' => 'Read-only MySQL/MariaDB assessment. Local migration accounts may retain schema DDL. Production runtime accounts need only SELECT/INSERT/UPDATE/DELETE. Roles or unrecognized grants fail closed for manual review. TLS cipher checks do not certify peer identity, storage encryption, firewall rules or backup recovery.'];
        if ($this->option('json')) {
            $this->line(json_encode($report, JSON_PRETTY_PRINT | JSON_THROW_ON_ERROR));
        } else {
            $this->table(['Database check', 'Passed'], collect($checks)->map(fn (bool $passed, string $name): array => [$name, $passed ? 'yes' : 'no'])->values()->all());
            $this->line($report['note']);
        }

        return $report['healthy'] ? self::SUCCESS : self::FAILURE;
    }
}
