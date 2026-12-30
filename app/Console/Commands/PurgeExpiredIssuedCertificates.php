<?php

namespace App\Console\Commands;

use App\CertificateType;
use App\Models\CertificateEvidence;
use App\Models\IssuedCertificate;
use Illuminate\Console\Command;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Support\Facades\Storage;

class PurgeExpiredIssuedCertificates extends Command
{
    protected $signature = 'certificates:purge-expired {--dry-run : Report expired certificates without deleting them}';

    protected $description = 'Clean expired certificate files while preserving request history and First Time Jobseeker issuance records';

    public function handle(): int
    {
        $dryRun = (bool) $this->option('dry-run');
        $purgedCount = 0;
        $jobseekerFilesCleaned = 0;

        // Revoked certificates are kept as a record of the revocation.
        IssuedCertificate::query()->whereNull('revoked_at')->chunkById(100, function (Collection $certificates) use (&$purgedCount, &$jobseekerFilesCleaned, $dryRun): void {
            foreach ($certificates as $certificate) {
                if (! $certificate->isExpired()) {
                    continue;
                }

                if ($certificate->certificate_type === CertificateType::FirstTimeJobseeker->value) {
                    if ($certificate->qr_code_path !== null || $certificate->photo_path !== null) {
                        $jobseekerFilesCleaned++;
                        if (! $dryRun) {
                            $this->deleteCertificateFiles($certificate);
                            $certificate->forceFill(['qr_code_path' => null, 'photo_path' => null])->save();
                        }
                    }

                    continue;
                }

                if ($dryRun) {
                    $purgedCount++;

                    continue;
                }

                // Its evidence photographs go with it, so they never fall back to being drafts.
                $evidence = CertificateEvidence::query()->where('issued_certificate_id', $certificate->id)->get();
                if (! $certificate->delete()) {
                    continue;
                }
                foreach ($evidence as $photograph) {
                    $photograph->delete();
                    Storage::disk('local')->delete($photograph->path);
                }

                $purgedCount++;
                $this->deleteCertificateFiles($certificate);
            }
        });

        $this->info($dryRun
            ? 'Expired certificates that would be deleted: '.$purgedCount
            : 'Expired certificates deleted: '.$purgedCount);
        $this->info(($dryRun ? 'Expired First Time Jobseeker files that would be cleaned: ' : 'Expired First Time Jobseeker files cleaned: ').$jobseekerFilesCleaned.'. Issuance records are retained for once-only checks.');

        return self::SUCCESS;
    }

    private function deleteCertificateFiles(IssuedCertificate $certificate): void
    {
        $qrPath = $certificate->qrStoragePath();
        if ($qrPath !== null) {
            Storage::disk('public')->delete($qrPath);
        }

        $photoPath = $certificate->photo_path;
        if ($photoPath !== null && str_starts_with($photoPath, 'certificate-photos/')) {
            Storage::disk('local')->delete($photoPath);
        }
    }
}
