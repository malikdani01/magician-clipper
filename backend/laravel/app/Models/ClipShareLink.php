<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/**
 * One public share link to one clip (Batch 24).
 *
 * The link itself is an HMAC-signed token (clip id + expiry,
 * keyed by APP_KEY) — the token is never stored, only its
 * SHA-256 hash, so a database read alone cannot mint a link.
 * Revocation is a timestamp: a revoked link answers 410 (gone),
 * an expired link answers 410, an unknown or tampered token
 * answers 404. Deleting the clip deletes its links (cascade).
 */
class ClipShareLink extends Model
{
    protected $fillable = [
        'clip_id',
        'token_hash',
        'expires_at',
        'revoked_at',
        'created_by',
    ];

    protected function casts(): array
    {
        return [
            'expires_at' => 'datetime',
            'revoked_at' => 'datetime',
        ];
    }

    public function clip()
    {
        return $this->belongsTo(Clip::class);
    }

    public function isRevoked(): bool
    {
        return $this->revoked_at !== null;
    }

    public function isExpired(): bool
    {
        return $this->expires_at !== null && $this->expires_at->isPast();
    }

    /** Public shape for list/create responses (the URL is only ever returned at creation). */
    public function toPublicArray(): array
    {
        return [
            'id' => $this->id,
            'clip_id' => $this->clip_id,
            'expires_at' => $this->expires_at,
            'revoked_at' => $this->revoked_at,
            'created_at' => $this->created_at,
        ];
    }
}
