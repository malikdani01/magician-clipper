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
 * queue), posted (the user posted it by hand), cancelled.
 */
class ScheduledPost extends Model
{
    use HasFactory;

    public const STATUS_SCHEDULED = 'scheduled';
    public const STATUS_POSTED = 'posted';
    public const STATUS_CANCELLED = 'cancelled';

    public const STATUSES = [
        self::STATUS_SCHEDULED,
        self::STATUS_POSTED,
        self::STATUS_CANCELLED,
    ];

    public const PLATFORMS = ['tiktok', 'instagram'];

    protected $fillable = [
        'user_id',
        'clip_id',
        'platform',
        'scheduled_at',
        'status',
    ];

    protected $casts = [
        'scheduled_at' => 'datetime',
    ];

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }

    public function clip(): BelongsTo
    {
        return $this->belongsTo(Clip::class);
    }

    /** The user-facing shape: clip title + job id ride along so the
     * queue page never needs a second request per row. */
    public function toUserArray(): array
    {
        $clip = $this->clip;
        return [
            'id' => $this->id,
            'clip_id' => $this->clip_id,
            'clip_title' => $clip?->title,
            'job_id' => $clip?->job_id,
            'platform' => $this->platform,
            'scheduled_at' => $this->scheduled_at?->toIso8601String(),
            'status' => $this->status,
            'created_at' => $this->created_at?->toIso8601String(),
            'updated_at' => $this->updated_at?->toIso8601String(),
        ];
    }
}
