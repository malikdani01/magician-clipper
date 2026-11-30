<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;

/**
 * Batch 23 (2026-11-30): the user's own AI-avatar provider key
 * (HeyGen / D-ID / Synthesia) — one row per user, mirroring
 * VoiceCloneSetting (same encrypted-secret contract).
 *
 * The key is the user's own — it is stored ENCRYPTED, never
 * returned by the API (see toUserArray), never logged, and only
 * ever sent to the provider's API (or the AVATAR_PROVIDER_API_URL
 * override). The worker fetches it per job over the Muse-guarded
 * /muse/jobs/{job}/avatar endpoint, and only when that job has an
 * avatar_id set.
 */
class AvatarProviderSetting extends Model
{
    use HasFactory;

    public const PROVIDER_HEYGEN = 'heygen';

    public const PROVIDER_DID = 'd-id';

    public const PROVIDER_SYNTHESIA = 'synthesia';

    public const PROVIDERS = [
        self::PROVIDER_HEYGEN,
        self::PROVIDER_DID,
        self::PROVIDER_SYNTHESIA,
    ];

    protected $fillable = [
        'user_id',
        'provider',
        'api_key',
    ];

    protected function casts(): array
    {
        return [
            // The key is stored ENCRYPTED in the DB (Laravel's
            // encrypted cast) — never plaintext, never in logs, never
            // returned by the API (see toUserArray()).
            'api_key' => 'encrypted',
        ];
    }

    public function user()
    {
        return $this->belongsTo(User::class);
    }

    /**
     * The shape the API returns: the provider + whether a key is
     * saved — never the key itself (the page shows "saved" and
     * only overwrites it when the user types a new one).
     */
    public function toUserArray(): array
    {
        return [
            'provider' => $this->provider ?? self::PROVIDER_HEYGEN,
            'has_key' => $this->api_key !== null && $this->api_key !== '',
        ];
    }
}
