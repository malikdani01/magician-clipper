<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;

class PushDelivery extends Model
{
    use HasFactory;

    protected $fillable = [
        'job_id',
        'event',
        'subscriptions_attempted',
        'subscriptions_succeeded',
        'error',
    ];

    public function job()
    {
        return $this->belongsTo(ProcessingJob::class, 'job_id');
    }
}
