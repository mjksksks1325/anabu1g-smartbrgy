<?php

namespace App\Console\Commands;

use Illuminate\Console\Attributes\Description;
use Illuminate\Console\Attributes\Signature;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use RuntimeException;
use Throwable;

#[Signature('security:privatize-attachments {--apply : Verify private copies, update references and remove public originals} {--json : Print counts only}')]
#[Description('Inventory or safely privatize legacy local document attachments; defaults to a dry run')]
class PrivatizeLegacyAttachments extends Command
{
    /**
     * Execute the console command.
     */
    public function handle(): int
    {
        if (config('filesystems.disks.public.driver') !== 'local' || config('filesystems.disks.local.driver') !== 'local') {
            $this->error('This command supports local disks only. Review remote storage migration separately.');

            return self::FAILURE;
        }
        $public = Storage::disk('public');
        $private = Storage::disk('local');
        $files = $public->allFiles('document-request-attachments');
        $moved = 0;
        $references = 0;
        if ($this->option('apply')) {
            try {
                $publicRoot = rtrim(str_replace('\\', '/', (string) realpath($public->path(''))), '/').'/';
                foreach ($files as $file) {
                    $source = $public->path($file);
                    $resolved = realpath($source);
                    if (! str_starts_with($file, 'document-request-attachments/') || str_contains($file, '..')
                        || $resolved === false || is_link($source)
                        || ! str_starts_with(strtolower(str_replace('\\', '/', $resolved)), strtolower($publicRoot))) {
                        throw new RuntimeException('Unsafe source path.');
                    }
                    $destination = 'legacy-public-attachments/'.$file;
                    $sourceHash = hash_file('sha256', $source);
                    if (! $private->exists($destination)) {
                        $stream = $public->readStream($file);
                        if (! is_resource($stream)) {
                            throw new RuntimeException('Attachment could not be read.');
                        }
                        try {
                            if (! $private->writeStream($destination, $stream)) {
                                throw new RuntimeException('Private copy could not be written.');
                            }
                        } finally {
                            fclose($stream);
                        }
                    }
                    $privateHash = hash_file('sha256', $private->path($destination));
                    if ($sourceHash === false || $privateHash === false || ! hash_equals($sourceHash, $privateHash)) {
                        throw new RuntimeException('Private copy verification failed.');
                    }
                    $references += DB::transaction(function () use ($file, $destination, $private): int {
                        $updated = 0;
                        foreach (DB::table('document_requests')->whereNotNull('attachment_path')->select(['id', 'attachment_path', 'private_attachment_path'])->lockForUpdate()->get() as $row) {
                            $path = ltrim((string) parse_url($row->attachment_path, PHP_URL_PATH), '/');
                            if (str_starts_with($path, 'storage/')) {
                                $path = substr($path, strlen('storage/'));
                            }
                            if ($path !== $file) {
                                continue;
                            }
                            $target = $row->private_attachment_path && $private->exists($row->private_attachment_path)
                                ? $row->private_attachment_path : $destination;
                            DB::table('document_requests')->where('id', $row->id)->update(['attachment_path' => null, 'private_attachment_path' => $target]);
                            $updated++;
                        }

                        return $updated;
                    });
                    if (! $public->delete($file)) {
                        throw new RuntimeException('The public original could not be removed.');
                    }
                    $moved++;
                }
            } catch (Throwable) {
                $this->error('Attachment privatization stopped. Public originals were removed only after verified private copies; review storage permissions or conflicting archives.');

                return self::FAILURE;
            }
        }
        $report = ['dry_run' => ! $this->option('apply'), 'public_files_found' => count($files), 'files_preserved_privately' => $moved, 'references_updated' => $references];
        $this->line(json_encode($report, JSON_PRETTY_PRINT | JSON_THROW_ON_ERROR));

        return $this->option('apply') || $files === [] ? self::SUCCESS : self::FAILURE;
    }
}
