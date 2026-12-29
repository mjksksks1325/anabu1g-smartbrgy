<?php

namespace App\Console\Commands;

use App\Models\DocumentRequest;
use App\Models\Household;
use App\Models\Incident;
use App\Models\IssuedCertificate;
use App\Models\Resident;
use App\Models\ResidentRegistrationApplication;
use App\Models\User;
use App\Models\VoterRegistration;
use Illuminate\Console\Attributes\Description;
use Illuminate\Console\Attributes\Signature;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Throwable;

#[Signature('security:privacy-inventory {--verify-storage : Read encrypted columns in chunks and count authentication failures without printing values} {--json : Print the redacted inventory}')]
#[Description('Review declared resident data protection; never changes records, searches, keys or retention')]
class ReviewResidentPrivacy extends Command
{
    /**
     * Execute the console command.
     */
    public function handle(): int
    {
        $models = [Resident::class, User::class, Household::class, DocumentRequest::class, ResidentRegistrationApplication::class, Incident::class, IssuedCertificate::class, VoterRegistration::class];
        $plaintext = [
            'residents' => ['resident_number', 'first_name', 'middle_name', 'last_name', 'suffix', 'date_of_birth', 'gender', 'civil_status', 'purok', 'nationality', 'special_groups'],
            'users' => ['name', 'email'],
            'document_requests' => ['full_name'],
            'voter_registrations' => ['precinct_number', 'cluster_number', 'registration_date'],
        ];
        $tables = [];
        $failures = 0;
        try {
            foreach ($models as $class) {
                $model = new $class;
                $table = $model->getTable();
                if (! Schema::hasTable($table)) {
                    continue;
                }
                $columns = Schema::getColumnListing($table);
                $encrypted = array_keys(array_filter($model->getCasts(), fn (string $cast): bool => str_starts_with($cast, 'encrypted')));
                if ($class === User::class) {
                    $encrypted = array_merge($encrypted, ['two_factor_secret', 'two_factor_recovery_codes']);
                }
                $encrypted = array_values(array_intersect($encrypted, $columns));
                $entry = ['table' => $table, 'encrypted_or_framework_encrypted' => $encrypted,
                    'hashed_casts' => array_values(array_intersect(array_keys(array_filter($model->getCasts(), fn (string $cast): bool => $cast === 'hashed')), $columns)),
                    'reviewed_plaintext_fields' => array_values(array_intersect($plaintext[$table] ?? [], $columns)),
                    'ciphertext_values_checked' => 0, 'ciphertext_failures' => 0];
                if ($this->option('verify-storage') && $encrypted !== []) {
                    DB::table($table)->select(['id', ...$encrypted])->chunkById(200, function ($rows) use ($encrypted, &$entry): void {
                        foreach ($rows as $row) {
                            foreach ($encrypted as $column) {
                                if ($row->{$column} === null) {
                                    continue;
                                }
                                $entry['ciphertext_values_checked']++;
                                try {
                                    Crypt::decryptString((string) $row->{$column});
                                } catch (Throwable) {
                                    $entry['ciphertext_failures']++;
                                }
                            }
                        }
                    });
                }
                $failures += $entry['ciphertext_failures'];
                $tables[] = $entry;
            }
        } catch (Throwable) {
            $this->error('Privacy inventory could not complete; no values, SQL or credentials are printed.');

            return self::FAILURE;
        }
        $report = ['mode' => 'read_only', 'storage_verified' => (bool) $this->option('verify-storage'), 'ciphertext_failures' => $failures,
            'tables' => $tables, 'retention_deletion_enabled' => false,
            'review_required' => ['Approve an official retention policy before deleting records, exports or audit evidence.', 'Plan identity-field encryption together with search, sorting, uniqueness, age filters, imports and reporting tests.', 'Review export permissions and all duplicate snapshots. This is a bounded inventory, not an exhaustive PII or infrastructure audit.'],
        ];
        $this->line(json_encode($report, JSON_PRETTY_PRINT | JSON_THROW_ON_ERROR));

        return $failures === 0 ? self::SUCCESS : self::FAILURE;
    }
}
