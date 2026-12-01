<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/**
 * Batch 25 (2026-12-01): one cached TikTok trending sound.
 *
 * Rows are written ONLY by TrendingSoundService::refresh() from a
 * live fetch of TikTok's trending-music feed — never hand-written,
 * never seeded. fetched_at is the fetch time; list() treats rows
 * older than 6 hours as stale and re-fetches instead of serving
 * them as "trending".
 */
class TrendingSound extends Model
{
    protected $fillable = [
        'music_id',
        'title',
        'author',
        'play_url',
        'cover_url',
        'video_count',
        'source',
        'fetched_at',
    ];

    protected function casts(): array
    {
        return [
            'video_count' => 'integer',
            'fetched_at' => 'datetime',
        ];
    }

    public function toUserArray(): array
    {
        return [
            'id' => $this->id,
            'music_id' => $this->music_id,
            'title' => $this->title,
            'author' => $this->author,
            'play_url' => $this->play_url,
            'cover_url' => $this->cover_url,
            'video_count' => $this->video_count,
            'source' => $this->source,
            'fetched_at' => $this->fetched_at,
        ];
    }
}
