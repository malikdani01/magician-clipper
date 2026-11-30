<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;

/**
 * Batch 23 (2026-11-30): a user's AI avatar / digital twin
 * (talking-head presenter) — one row per avatar they registered
 * from an avatar provider (HeyGen, D-ID, Synthesia).
 *
 * provider_avatar_id is the PROVIDER's avatar id — the value the
 * worker would send to the provider's video API. preview_image_url
 * is an optional still of the avatar (a URL the user pasted, never
 * an uploaded file). settings is provider-specific JSON (voice id,
 * background, …). No key is stored here — the provider key lives
 * on AvatarProviderSetting (or in env) and is never returned.
 *
 * Honest state (Batch 23): no avatar provider is wired up yet —
 * the worker looks the avatar + key up per job and, with no key /
 * no provider, renders normally with an honest note ("avatar
 * skipped — no avatar provider key configured"). No fake human
 * presenter is ever rendered.
 */
class Avatar extends Model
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

    /**
     * What each provider can do, once a key is configured. The
     * worker reads `configured` from the provider setting — a
     * capability listed here is what the provider OFFERS, not a
     * claim that it works on this server today.
     */
    public const PROVIDER_CAPABILITIES = [
        self::PROVIDER_HEYGEN => ['talking-head video', 'voice + script to video'],
        self::PROVIDER_DID => ['talking-head video', 'voice + script to video'],
        self::PROVIDER_SYNTHESIA => ['talking-head video', 'voice + script to video'],
    ];

    protected $fillable = [
        'user_id',
        'name',
        'provider',
        'provider_avatar_id',
        'preview_image_url',
        'settings',
    ];

    protected function casts(): array
    {
        return [
            'settings' => 'array',
        ];
    }

    public function user()
    {
        return $this->belongsTo(User::class);
    }

    /**
     * The shape the API returns: everything the avatars page needs.
     * No key is ever involved here (keys live on the provider
     * setting, never on the avatar row).
     */
    public function toUserArray(): array
    {
        return [
            'id' => $this->id,
            'name' => $this->name,
            'provider' => $this->provider,
            'provider_avatar_id' => $this->provider_avatar_id,
            'preview_image_url' => $this->preview_image_url,
            'settings' => $this->settings ?? [],
            'created_at' => $this->created_at?->toIso8601String(),
        ];
    }
}
