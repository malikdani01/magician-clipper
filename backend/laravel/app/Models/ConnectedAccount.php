<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Batch 26 (2026-12-01): a connected TikTok / Instagram account.
 *
 * One row per (user, platform). Created ONLY by a real OAuth
 * callback (ConnectedAccountController::callback) — the token
 * comes from the platform, never typed in, never invented.
 * Tokens are stored ENCRYPTED and are NEVER returned by the API
 * (see toUserArray): the page shows the account name/handle and
 * the status, and "connected" means only that a token was stored
 * and has not yet been rejected — the first real post attempt is
 * what proves the token still works, and a rejection flips the
 * status to token_expired with the exact error kept in last_error.
 */
class ConnectedAccount extends Model
{
    public const PLATFORM_TIKTOK = 'tiktok';
    public const PLATFORM_INSTAGRAM = 'instagram';

    public const PLATFORMS = [
        self::PLATFORM_TIKTOK,
        self::PLATFORM_INSTAGRAM,
    ];

    public const STATUS_CONNECTED = 'connected';
    public const STATUS_TOKEN_EXPIRED = 'token_expired';
    public const STATUS_DISCONNECTED = 'disconnected';

    public const STATUSES = [
        self::STATUS_CONNECTED,
        self::STATUS_TOKEN_EXPIRED,
        self::STATUS_DISCONNECTED,
    ];

    public const PLATFORM_LABELS = [
        self::PLATFORM_TIKTOK => 'TikTok',
        self::PLATFORM_INSTAGRAM => 'Instagram',
    ];

    protected $fillable = [
        'user_id',
        'platform',
        'platform_user_id',
        'account_name',
        'account_handle',
        'access_token',
        'refresh_token',
        'token_expires_at',
        'scopes',
        'status',
        'last_error',
        'connected_at',
    ];

    protected function casts(): array
    {
        return [
            // Tokens are stored ENCRYPTED — never plaintext, never
            // in logs, never returned by the API.
            'access_token' => 'encrypted',
            'refresh_token' => 'encrypted',
            'scopes' => 'array',
            'token_expires_at' => 'datetime',
            'connected_at' => 'datetime',
        ];
    }

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }

    public static function label(string $platform): string
    {
        return self::PLATFORM_LABELS[$platform] ?? $platform;
    }

    /** True when the stored token is believed usable: connected and not past expiry. */
    public function tokenUsable(): bool
    {
        if ($this->status !== self::STATUS_CONNECTED) {
            return false;
        }
        if (empty($this->access_token)) {
            return false;
        }
        if ($this->token_expires_at !== null && $this->token_expires_at->isPast()) {
            return false;
        }

        return true;
    }

    /**
     * The shape the API returns: identity + status only. Tokens
     * are NEVER in here (the page shows "Connected as @handle" and
     * a Disconnect button, never a token).
     */
    public function toUserArray(): array
    {
        return [
            'id' => $this->id,
            'platform' => $this->platform,
            'platform_label' => self::label($this->platform),
            'platform_user_id' => $this->platform_user_id,
            'account_name' => $this->account_name,
            'account_handle' => $this->account_handle,
            'status' => $this->status,
            'has_access_token' => ! empty($this->access_token),
            'token_expires_at' => $this->token_expires_at?->toIso8601String(),
            'scopes' => $this->scopes ?? [],
            'last_error' => $this->last_error,
            'connected_at' => $this->connected_at?->toIso8601String(),
            'created_at' => $this->created_at?->toIso8601String(),
            'updated_at' => $this->updated_at?->toIso8601String(),
        ];
    }
}
