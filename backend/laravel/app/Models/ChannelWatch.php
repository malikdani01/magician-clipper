<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

/**
 * Batch 25 (2026-12-01): a watched channel/profile.
 *
 * The checker polls the channel's public feed (YouTube RSS;
 * TikTok via tikwm) on check_interval_minutes and auto-creates a
 * job in project_id when a new video appears. job_settings is the
 * validated job-creation snapshot the auto-jobs are built from.
 * status is 'active' or 'paused' — a failed check never pauses
 * the watch by itself; the failure is recorded in last_error and
 * shown on the list page, and the next check retries.
 */
class ChannelWatch extends Model
{
    public const STATUS_ACTIVE = 'active';
    public const STATUS_PAUSED = 'paused';

    public const MIN_CHECK_INTERVAL_MINUTES = 30;

    protected $fillable = [
        'user_id',
        'project_id',
        'platform',
        'channel_url',
        'channel_ref',
        'channel_title',
        'job_settings',
        'check_interval_minutes',
        'last_seen_video_id',
        'last_seen_video_title',
        'last_checked_at',
        'last_error',
        'status',
    ];

    protected function casts(): array
    {
        return [
            'job_settings' => 'array',
            'check_interval_minutes' => 'integer',
            'last_checked_at' => 'datetime',
        ];
    }

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }

    public function project(): BelongsTo
    {
        return $this->belongsTo(Project::class);
    }

    public function detections(): HasMany
    {
        return $this->hasMany(ChannelWatchDetection::class);
    }

    /** True when the watch is due for a check (never checked, or the interval has passed). */
    public function isDue(): bool
    {
        if ($this->status !== self::STATUS_ACTIVE) {
            return false;
        }
        if ($this->last_checked_at === null) {
            return true;
        }

        return $this->last_checked_at->diffInMinutes(now()) >= $this->check_interval_minutes;
    }

    public function toUserArray(): array
    {
        return [
            'id' => $this->id,
            'project_id' => $this->project_id,
            'platform' => $this->platform,
            'channel_url' => $this->channel_url,
            'channel_ref' => $this->channel_ref,
            'channel_title' => $this->channel_title,
            'job_settings' => $this->job_settings,
            'check_interval_minutes' => $this->check_interval_minutes,
            'last_seen_video_id' => $this->last_seen_video_id,
            'last_seen_video_title' => $this->last_seen_video_title,
            'last_checked_at' => $this->last_checked_at,
            'last_error' => $this->last_error,
            'status' => $this->status,
            'detections_count' => $this->detections()->count(),
            'created_at' => $this->created_at,
        ];
    }
}
