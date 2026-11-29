<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;

/**
 * Batch 19 (2026-11-29): the user's own free Pexels API key for
 * B-roll stock footage — one row per user, mirroring
 * CloudStorageSetting (same encrypted-secret contract).
 *
 * The key is the user's own (free from pexels.com/api) — it is
 * stored ENCRYPTED, never returned by the API (see toUserArray),
 * never logged, and only ever sent to api.pexels.com. The worker
 * fetches it per job over the Muse-guarded /muse/jobs/{job}/
 * stock-key endpoint, and only when that job has B-roll on.
 */
class StockFootageSetting extends Model
{
    use HasFactory;

    protected $fillable = [
        'user_id',
        'api_key',
        'enabled',
    ];

    protected function casts(): array
    {
        return [
            // The key is stored ENCRYPTED in the DB (Laravel's
            // encrypted cast) — never plaintext, never in logs, never
            // returned by the API (see toUserArray()).
            'api_key' => 'encrypted',
            'enabled' => 'boolean',
        ];
    }

    public function user()
    {
        return $this->belongsTo(User::class);
    }

    /**
     * The shape the API returns: everything the settings page needs
     * EXCEPT the key (which is never sent back — the page shows
     * "saved" and only overwrites it when the user types a new one).
     */
    public function toUserArray(): array
    {
        return [
            'api_key_saved' => $this->api_key !== null && $this->api_key !== '',
            'enabled' => (bool) $this->enabled,
        ];
    }
}
