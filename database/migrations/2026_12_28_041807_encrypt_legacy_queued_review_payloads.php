<?php

use Illuminate\Contracts\Encryption\DecryptException;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    /**
     * Run the migrations.
     */
    public function up(): void
    {
        $this->transformPayloads(encrypt: true);
    }

    /**
     * Reverse the migrations.
     */
    public function down(): void
    {
        $this->transformPayloads(encrypt: false);
    }

    private function transformPayloads(bool $encrypt): void
    {
        DB::transaction(function () use ($encrypt): void {
            foreach (['jobs', 'failed_jobs'] as $table) {
                DB::table($table)->select(['id', 'payload'])->lockForUpdate()->chunkById(100, function ($rows) use ($table, $encrypt): void {
                    foreach ($rows as $row) {
                        $payload = json_decode($row->payload, true);
                        if (! is_array($payload) || ! is_array($payload['data'] ?? null)
                            || ($payload['data']['commandName'] ?? null) !== 'Illuminate\\Notifications\\SendQueuedNotifications'
                            || ! is_string($payload['data']['command'] ?? null)) {
                            continue;
                        }
                        $command = $payload['data']['command'];
                        if ($encrypt) {
                            if (! str_starts_with($command, 'O:') || ! str_contains($command, 'App\\Notifications\\ResidentRegistrationReviewedNotification')) {
                                continue;
                            }
                            $payload['data']['command'] = Crypt::encrypt($command);
                        } else {
                            if (str_starts_with($command, 'O:')) {
                                continue;
                            }
                            try {
                                $plaintext = Crypt::decrypt($command);
                            } catch (DecryptException) {
                                continue;
                            }
                            if (! is_string($plaintext) || ! str_contains($plaintext, 'App\\Notifications\\ResidentRegistrationReviewedNotification')) {
                                continue;
                            }
                            $payload['data']['command'] = $plaintext;
                        }
                        DB::table($table)->where('id', $row->id)->update(['payload' => json_encode($payload, JSON_THROW_ON_ERROR)]);
                    }
                });
            }
        });
    }
};
