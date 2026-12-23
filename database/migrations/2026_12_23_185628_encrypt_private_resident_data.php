<?php

use Illuminate\Contracts\Encryption\DecryptException;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /** @var array<string, array<string, array{type: string, nullable: bool, length?: int}>> */
    private const COLUMNS = [
        'residents' => [
            'address' => ['type' => 'text', 'nullable' => false],
            'contact_number' => ['type' => 'string', 'length' => 20, 'nullable' => true],
        ],
        'document_requests' => [
            'address' => ['type' => 'text', 'nullable' => false],
            'contact_number' => ['type' => 'string', 'nullable' => true],
            'email' => ['type' => 'string', 'nullable' => true],
            'purpose' => ['type' => 'string', 'nullable' => true],
            'business_name' => ['type' => 'string', 'nullable' => true],
            'rejection_reason' => ['type' => 'text', 'nullable' => true],
        ],
        'issued_certificates' => [
            'resident_snapshot' => ['type' => 'json', 'nullable' => true],
            'purpose' => ['type' => 'string', 'nullable' => true],
            'revocation_reason' => ['type' => 'text', 'nullable' => true],
        ],
        'incidents' => [
            'details' => ['type' => 'text', 'nullable' => false],
            'resolution_notes' => ['type' => 'text', 'nullable' => true],
            'remarks' => ['type' => 'text', 'nullable' => true],
            'attachments' => ['type' => 'json', 'nullable' => true],
        ],
        'barangay_protection_orders' => [
            'protected_person' => ['type' => 'string', 'nullable' => false],
            'respondent' => ['type' => 'string', 'nullable' => false],
            'issuing_authority' => ['type' => 'string', 'nullable' => false],
            'internal_remarks' => ['type' => 'text', 'nullable' => true],
            'supporting_document_reference' => ['type' => 'string', 'nullable' => true],
        ],
        'resident_request_restrictions' => [
            'internal_reason' => ['type' => 'text', 'nullable' => false],
            'resident_visible_reason' => ['type' => 'string', 'nullable' => true],
            'lift_reason' => ['type' => 'text', 'nullable' => true],
        ],
        'resident_registration_applications' => [
            'remarks' => ['type' => 'text', 'nullable' => true],
        ],
    ];

    public function up(): void
    {
        foreach (self::COLUMNS as $tableName => $columns) {
            Schema::table($tableName, function (Blueprint $table) use ($columns): void {
                foreach ($columns as $column => $definition) {
                    $table->longText($column)->nullable($definition['nullable'])->change();
                }
            });
        }

        $this->transformValues(encrypt: true);
    }

    public function down(): void
    {
        $this->transformValues(encrypt: false);

        foreach (self::COLUMNS as $tableName => $columns) {
            Schema::table($tableName, function (Blueprint $table) use ($columns): void {
                foreach ($columns as $column => $definition) {
                    $field = match ($definition['type']) {
                        'string' => $table->string($column, $definition['length'] ?? 255),
                        'json' => $table->json($column),
                        default => $table->text($column),
                    };
                    $field->nullable($definition['nullable'])->change();
                }
            });
        }
    }

    /** Convert raw rows, including archived records, without changing timestamps or running model events. */
    private function transformValues(bool $encrypt): void
    {
        DB::transaction(function () use ($encrypt): void {
            foreach (self::COLUMNS as $tableName => $columns) {
                DB::table($tableName)->select(['id', ...array_keys($columns)])->lockForUpdate()
                    ->chunkById(100, function ($rows) use ($tableName, $columns, $encrypt): void {
                        foreach ($rows as $row) {
                            $changes = [];
                            foreach (array_keys($columns) as $column) {
                                $value = $row->{$column};
                                if ($value === null) {
                                    continue;
                                }
                                if (! is_string($value)) {
                                    throw new RuntimeException('Unexpected value in '.$tableName.'.'.$column.'. No personal values were converted.');
                                }
                                if ($encrypt) {
                                    try {
                                        Crypt::decryptString($value);

                                        continue;
                                    } catch (DecryptException) {
                                        $changes[$column] = Crypt::encryptString($value);
                                    }
                                } else {
                                    $changes[$column] = Crypt::decryptString($value);
                                }
                            }
                            if ($changes !== []) {
                                DB::table($tableName)->where('id', $row->id)->update($changes);
                            }
                        }
                    });
            }
        });
    }
};
