<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Batch 26 (2026-12-01): the user's own developer-app
 * credentials for TikTok / Instagram OAuth — one row per
 * (user, platform), mirroring VoiceCloneSetting (same
 * encrypted-secret contract).
 *
 * There are NO developer apps yet: until the user creates one
 * (TikTok for Developers / Meta for Developers) and pastes its
 * Client ID + Client Secret here, the Connected Accounts page
 * shows "not configured" and Connect honestly refuses with 422
 * app_not_configured. The credentials are stored ENCRYPTED, never
 * returned by the API (toUserArray exposes only has_client_id /
 * has_client_secret), never logged, and only ever sent to the
 * platform's OAuth endpoints. The redirect URI is derived from
 * the API host and is public — it is what the user allow-lists in
 * the developer app, so the page shows it in full.
 */
class PlatformAppSetting extends Model
{
    protected $fillable = [
        'user_id',
        'platform',
        'client_id',
        'client_secret',
    ];

    protected function casts(): array
    {
        return [
            // Stored ENCRYPTED — never plaintext, never in logs,
            // never returned by the API (see toUserArray()).
            'client_id' => 'encrypted',
            'client_secret' => 'encrypted',
        ];
    }

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }

    /** True when both halves of the developer-app credentials are saved. */
    public function isConfigured(): bool
    {
        return ! empty($this->client_id) && ! empty($this->client_secret);
    }

    /**
     * The OAuth callback URL for this platform — the exact URL the
     * user must allow-list in the developer app. Derived from the
     * API host, so it is the same for every user on this install.
     */
    public static function redirectUri(string $platform): string
    {
        return rtrim((string) config('app.url'), '/')
            .'/api/v1/connected-accounts/'.$platform.'/callback';
    }

    /**
     * The shape the API returns: the platform + whether each half
     * is saved + the redirect URI — never the credentials
     * themselves (the page shows "saved" and only overwrites a
     * half when the user types a new value).
     */
    public function toUserArray(): array
    {
        return [
            'platform' => $this->platform,
            'platform_label' => ConnectedAccount::label($this->platform),
            'has_client_id' => ! empty($this->client_id),
            'has_client_secret' => ! empty($this->client_secret),
            'configured' => $this->isConfigured(),
            'redirect_uri' => self::redirectUri($this->platform),
            'updated_at' => $this->updated_at?->toIso8601String(),
        ];
    }
}
