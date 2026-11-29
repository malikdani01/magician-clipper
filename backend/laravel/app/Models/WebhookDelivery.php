<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;

/**
 * Batch 20 (2026-11-29): one row per webhook delivery ATTEMPT —
 * the audit trail the user checks in Settings → Webhooks. A failed
 * delivery is retried once; both attempts are recorded with the real
 * HTTP status (or the real error), never a claimed success.
 */
class WebhookDelivery extends Model
{
    use HasFactory;

    protected $fillable = [
        'webhook_subscription_id',
        'event',
        'job_id',
        'clip_id',
        'attempt',
        'status_code',
        'response_body',
        'error',
        'delivered_at',
    ];

    protected function casts(): array
    {
        return [
            'attempt' => 'integer',
            'status_code' => 'integer',
            'delivered_at' => 'datetime',
        ];
    }

    public function subscription()
    {
        return $this->belongsTo(WebhookSubscription::class, 'webhook_subscription_id');
    }

    public function toUserArray(): array
    {
        return [
            'id' => $this->id,
            'event' => $this->event,
            'job_id' => $this->job_id,
            'clip_id' => $this->clip_id,
            'attempt' => $this->attempt,
            'status_code' => $this->status_code,
            'response_body' => $this->response_body,
            'error' => $this->error,
            'delivered_at' => $this->delivered_at,
        ];
    }
}
