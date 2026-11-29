<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;

/**
 * Batch 20 (2026-11-29): a user's webhook subscription — a URL +
 * the events they want (job.ready / job.failed / clip.ready).
 *
 * The HMAC secret is stored ENCRYPTED (Laravel's encrypted cast),
 * is shown to the user exactly once at creation, and is never
 * returned by the API afterwards (see toUserArray). It signs every
 * delivery: X-Magician-Signature: sha256=<hmac of the raw body>.
 */
class WebhookSubscription extends Model
{
    use HasFactory;

    protected $fillable = [
        'user_id',
        'url',
        'events',
        'secret',
        'active',
        'last_delivery_at',
    ];

    protected function casts(): array
    {
        return [
            'events' => 'array',
            // Encrypted at rest — the plaintext exists only in the
            // create response, never in the DB or the logs.
            'secret' => 'encrypted',
            'active' => 'boolean',
            'last_delivery_at' => 'datetime',
        ];
    }

    public function user()
    {
        return $this->belongsTo(User::class);
    }

    public function deliveries()
    {
        return $this->hasMany(WebhookDelivery::class)->orderByDesc('id');
    }

    /**
     * The shape the API returns: everything the settings page needs
     * EXCEPT the secret (which is never sent back after creation).
     */
    public function toUserArray(): array
    {
        return [
            'id' => $this->id,
            'url' => $this->url,
            'events' => $this->events ?? [],
            'active' => (bool) $this->active,
            'secret_saved' => $this->secret !== null && $this->secret !== '',
            'last_delivery_at' => $this->last_delivery_at,
            'created_at' => $this->created_at,
        ];
    }
}
