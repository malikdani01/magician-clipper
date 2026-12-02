<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;

class PushSubscription extends Model
{
    use HasFactory;

    protected $fillable = [
        'user_id',
        'endpoint',
        'p256dh',
        'auth',
        'label',
        'user_agent',
    ];

    public function user()
    {
        return $this->belongsTo(User::class);
    }

    /**
     * What the API returns for one of the user's subscriptions.
     * The encryption keys (p256dh/auth) are never returned — the
     * browser already has them; the list only needs the endpoint
     * (so the UI can match it against this browser's subscription)
     * plus the label and date.
     */
    public function toUserArray(): array
    {
        return [
            'id' => $this->id,
            'endpoint' => $this->endpoint,
            'label' => $this->label,
            'user_agent' => $this->user_agent,
            'created_at' => $this->created_at?->toIso8601String(),
        ];
    }
}
