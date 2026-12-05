<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Batch 18 — Workflow (2026-11-28): one row in the posting queue.
 * Scheduling side ONLY — no auto-posting: the row records the
 * user's own plan to post a Ready clip on a platform at a future
 * time. The user posts it themselves (from their phone) and then
 * marks the row Posted, or Cancels it. Statuses: scheduled (in the
 * queue), posted (the user posted it by hand, or a Post-now
 * attempt succeeded), cancelled.
 *
 * Batch 26 (2026-12-01): the queue gained a real Post-now path.
 * A row can carry connected_account_id (the account it should go
 * out on — nullable; scheduling without an account is still
 * allowed, Post now then refuses honestly with
 * account_not_connected). A Post-now attempt is recorded honestly:
 * post_attempted_at (when tried), posted_at (when it succeeded),
 * post_error (the exact failure reason when it did not — the row
 * moves to status 'failed' and the user can retry Post now or
 * reschedule), post_reference (the platform's publish/media id on
 * success). Rows still only change state through the user's own
 * actions — nothing is ever auto-posted.
 */
class ScheduledPost extends Model
{
    use HasFactory;

    public const STATUS_SCHEDULED = 'scheduled';
    public const STATUS_POSTED = 'posted';
    public const STATUS_CANCELLED = 'cancelled';
    public const STATUS_FAILED = 'failed';

    public const STATUSES = [
        self::STATUS_SCHEDULED,
        self::STATUS_POSTED,
        self::STATUS_CANCELLED,
        self::STATUS_FAILED,
    ];

    public const PLATFORMS = ['tiktok', 'instagram'];

    protected $fillable = [
        'user_id',
        'clip_id',
        'connected_account_id',
        'platform',
        'scheduled_at',
        // Full notification coverage (2026-12-06): when the
        // once-only "your post is due" reminder was sent (null =
        // not reminded yet). The row stays 'scheduled' until the
        // user posts or cancels it.
        'reminded_at',
        'status',
        'post_attempted_at',
        'posted_at',
        'post_error',
        'post_reference',
    ];

    protected $casts = [
        'scheduled_at' => 'datetime',
        'reminded_at' => 'datetime',
        'post_attempted_at' => 'datetime',
        'posted_at' => 'datetime',
    ];

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }

    public function clip(): BelongsTo
    {
        return $this->belongsTo(Clip::class);
    }

    public function connectedAccount(): BelongsTo
    {
        return $this->belongsTo(ConnectedAccount::class);
    }

    /** True when the row is in a state Post now may be attempted from. */
    public function canPostNow(): bool
    {
        return in_array($this->status, [
            self::STATUS_SCHEDULED,
            self::STATUS_FAILED,
        ], true);
    }

    /** The user-facing shape: clip title + job id ride along so the
     * queue page never needs a second request per row. */
    public function toUserArray(): array
    {
        $clip = $this->clip;
        $account = $this->connectedAccount;

        return [
            'id' => $this->id,
            'clip_id' => $this->clip_id,
            'clip_title' => $clip?->title,
            'job_id' => $clip?->job_id,
            'platform' => $this->platform,
            'connected_account_id' => $this->connected_account_id,
            'connected_account' => $account ? [
                'id' => $account->id,
                'platform' => $account->platform,
                'account_name' => $account->account_name,
                'account_handle' => $account->account_handle,
                'status' => $account->status,
            ] : null,
            'scheduled_at' => $this->scheduled_at?->toIso8601String(),
            'status' => $this->status,
            'post_attempted_at' => $this->post_attempted_at?->toIso8601String(),
            'posted_at' => $this->posted_at?->toIso8601String(),
            'post_error' => $this->post_error,
            'post_reference' => $this->post_reference,
            'created_at' => $this->created_at?->toIso8601String(),
            'updated_at' => $this->updated_at?->toIso8601String(),
        ];
    }
}
