<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasOne;

class DocumentRequest extends Model
{
    public function historyVersion(): string
    {
        return hash('sha256', serialize([$this->status, $this->remarks, $this->rejection_reason]));
    }

    protected $fillable = [
        'reference_code',
        'resident_id',
        'source',
        'document_type',
        'full_name',
        'date_of_birth',
        'address',
        'contact_number',
        'email',
        'purpose',
        'business_name',
        'attachment_path',
        'private_attachment_path',
        'status',
        'remarks',
        'rejection_reason',
        'rejected_at',
        'rejected_by',
    ];

    protected $hidden = ['private_attachment_path'];

    public function getAttachmentPathAttribute(?string $value): ?string
    {
        return $this->private_attachment_path || $value
            ? route('staff.document-requests.attachment', $this)
            : null;
    }

    /**
     * @return HasOne<IssuedCertificate, $this>
     */
    public function issuedCertificate(): HasOne
    {
        return $this->hasOne(IssuedCertificate::class);
    }

    /** @return BelongsTo<Resident, $this> */
    public function resident(): BelongsTo
    {
        return $this->belongsTo(Resident::class);
    }

    /** @return BelongsTo<User, $this> */
    public function rejectedBy(): BelongsTo
    {
        return $this->belongsTo(User::class, 'rejected_by')->withTrashed();
    }

    /** @return array<string, string> */
    protected function casts(): array
    {
        return [
            'address' => 'encrypted',
            'contact_number' => 'encrypted',
            'email' => 'encrypted',
            'purpose' => 'encrypted',
            'business_name' => 'encrypted',
            'rejection_reason' => 'encrypted',
            'rejected_at' => 'datetime',
        ];
    }
}
