<?php

use Illuminate\Contracts\Encryption\DecryptException;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /** @var array<string, array<string, string>> */
    private const COLUMNS = [
        'resident_registration_applications' => ['details' => 'json', 'email' => 'string'],
        'households' => ['address' => 'text'],
    ];

    /**
     * Run the migrations.
     */
    public function up(): void
    {
        foreach (self::COLUMNS as $tableName => $columns) {
            Schema::table($tableName, function (Blueprint $table) use ($columns): void {
                foreach (array_keys($columns) as $column) {
                    $table->longText($column)->change();
                }
            });
        }
        $this->transformValues(encrypt: true);
    }

    /**
     * Reverse the migrations.
     */
    public function down(): void
    {
        $this->transformValues(encrypt: false);
        foreach (self::COLUMNS as $tableName => $columns) {
            Schema::table($tableName, function (Blueprint $table) use ($columns): void {
                foreach ($columns as $column => $type) {
                    $field = match ($type) {
                        'json' => $table->json($column),
                        'string' => $table->string($column),
                        default => $table->text($column),
                    };
                    $field->change();
                }
            });
        }
    }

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
                                if (! is_string($value)) {
                                    throw new RuntimeException('Unexpected value in '.$tableName.'.'.$column.'.');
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
