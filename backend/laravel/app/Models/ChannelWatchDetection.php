<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Batch 25 (2026-12-01): one video a channel watch already
 * handled. The unique (channel_watch_id, video_id) pair is the
 * hard guard against creating two jobs for the same video.
 */
class ChannelWatchDetection extends Model
{
    protected $fillable = [
        'channel_watch_id',
        'video_id',
        'video_url',
        'video_title',
        'job_id',
    ];

    public function watch(): BelongsTo
    {
        return $this->belongsTo(ChannelWatch::class, 'channel_watch_id');
    }

    public function job(): BelongsTo
    {
        return $this->belongsTo(ProcessingJob::class, 'job_id');
    }

    public function toUserArray(): array
    {
        return [
            'id' => $this->id,
            'channel_watch_id' => $this->channel_watch_id,
            'video_id' => $this->video_id,
            'video_url' => $this->video_url,
            'video_title' => $this->video_title,
            'job_id' => $this->job_id,
            'created_at' => $this->created_at,
        ];
    }
}
