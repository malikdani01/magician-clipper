<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class ClipRerender extends Model
{
    public const STATUS_QUEUED = 'queued';
    public const STATUS_PROCESSING = 'processing';
    public const STATUS_READY = 'ready';
    public const STATUS_FAILED = 'failed';

    protected $fillable = [
        'clip_id',
        'user_id',
        'caption_style',
        'status',
        'error_message',
        // Batch 9: A/B variant rows (is_variant) + the headline look
        // the variant renders with (null = the job's headline).
        'is_variant',
        'variant_headline_style',
        // Batch 19: transcript-editor cuts — the [start, end]
        // source-time spans the user deleted (JSON), re-applied by
        // the worker on the re-render. Null on style-only rows.
        'transcript_cuts',
        // Batch 25: the hook text the user picked from the clip's
        // hook variants (null = no hook change on this re-render).
        'headline_override',
    ];

    protected function casts(): array
    {
        return [
            'is_variant' => 'boolean',
            'transcript_cuts' => 'array',
        ];
    }

    public function clip(): BelongsTo
    {
        return $this->belongsTo(Clip::class);
    }

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }

    /**
     * What the worker needs to do the re-render: the clip's window and
     * its job (for the source), plus the requested style.
     */
    public function toWorkerArray(): array
    {
        $clip = $this->clip;

        return [
            'id' => $this->id,
            'clip_id' => $this->clip_id,
            'job_id' => $clip?->job_id,
            'project_id' => $clip?->project_id,
            'caption_style' => $this->caption_style,
            // Batch 9: a variant row renders a NEW clip (Variant B)
            // instead of replacing the original file in place.
            'is_variant' => (bool) $this->is_variant,
            'variant_headline_style' => $this->variant_headline_style,
            // Batch 19: the transcript-editor cuts this re-render
            // applies (null = a style-only re-render).
            'transcript_cuts' => $this->transcript_cuts,
            // Batch 25: the picked hook variant's text (null = the
            // headline is unchanged on this re-render).
            'headline_override' => $this->headline_override,
            'start_seconds' => $clip?->start_seconds,
            'end_seconds' => $clip?->end_seconds,
            'duration_seconds' => $clip?->duration_seconds,
            'status' => $this->status,
            'error_message' => $this->error_message,
            'created_at' => $this->created_at,
            'updated_at' => $this->updated_at,
        ];
    }

    public function toUserArray(): array
    {
        return [
            'id' => $this->id,
            'clip_id' => $this->clip_id,
            'caption_style' => $this->caption_style,
            'is_variant' => (bool) $this->is_variant,
            'variant_headline_style' => $this->variant_headline_style,
            'transcript_cuts' => $this->transcript_cuts,
            'headline_override' => $this->headline_override,
            'status' => $this->status,
            'error_message' => $this->error_message,
            'created_at' => $this->created_at,
            'updated_at' => $this->updated_at,
        ];
    }
}
