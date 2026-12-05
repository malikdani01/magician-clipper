<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;

class Notification extends Model
{
    use HasFactory;

    public const TYPE_JOB_READY = 'job_ready';
    public const TYPE_JOB_FAILED = 'job_failed';
    /**
     * Notifications (2026-12-06): the bell keeps every job event,
     * not just the terminal ones — a started job gets a row when
     * the worker claims it, a cancelled job when the cancel is
     * finalised. The phone banner for one job replaces the last
     * (same tag), so without these rows a fast started → failed
     * sequence would leave no in-app record of the start.
     */
    public const TYPE_JOB_STARTED = 'job_started';
    public const TYPE_JOB_CANCELLED = 'job_cancelled';
    /** Batch 10: an admin broadcast (all users or one user). */
    public const TYPE_BROADCAST = 'broadcast';
    /**
     * Full notification coverage (2026-12-06): every remaining
     * system event gets a bell row + a push through UserNotifier
     * (dedupe_key = one row per event occurrence). The bell list
     * endpoint and the bell component are type-generic — no UI
     * change was needed for any of these.
     */
    public const TYPE_RERENDER_READY = 'rerender_ready';
    public const TYPE_RERENDER_FAILED = 'rerender_failed';
    public const TYPE_CHANNEL_WATCH_NEW_VIDEO = 'channel_watch_new_video';
    public const TYPE_CHANNEL_WATCH_FAILED = 'channel_watch_failed';
    public const TYPE_PLAN_APPROVED = 'plan_approved';
    public const TYPE_PLAN_DECLINED = 'plan_declined';
    public const TYPE_PLAN_ASSIGNED = 'plan_assigned';
    public const TYPE_PLAN_EXPIRED = 'plan_expired';
    /** An admin ended the user's plan early (revoke). */
    public const TYPE_PLAN_REVOKED = 'plan_revoked';
    public const TYPE_ACCOUNT_SUSPENDED = 'account_suspended';
    public const TYPE_ACCOUNT_ACTIVATED = 'account_activated';
    public const TYPE_BULK_FINISHED = 'bulk_finished';
    public const TYPE_POST_DUE = 'post_due';
    /** An admin reset the user's password (AdminController). */
    public const TYPE_PASSWORD_RESET = 'password_reset';

    protected $fillable = [
        'user_id',
        'job_id',
        'type',
        'dedupe_key',
        'title',
        'body',
        'link',
        'read_at',
    ];

    protected function casts(): array
    {
        return [
            'read_at' => 'datetime',
        ];
    }

    public function user()
    {
        return $this->belongsTo(User::class);
    }

    public function job()
    {
        return $this->belongsTo(ProcessingJob::class, 'job_id');
    }

    public function scopeUnread($query)
    {
        return $query->whereNull('read_at');
    }

    public function isRead(): bool
    {
        return $this->read_at !== null;
    }
}
