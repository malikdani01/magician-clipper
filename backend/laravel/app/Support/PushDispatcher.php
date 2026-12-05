<?php

namespace App\Support;

use App\Models\ProcessingJob;
use App\Models\PushDelivery;
use App\Models\PushSubscription;
use App\Models\User;
use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\Log;

/**
 * Web Push notifications (2026-12-02): tell the JOB OWNER — and
 * only the job owner — when one of their jobs starts processing,
 * turns Ready, fails, or is cancelled. Modelled on
 * WebhookDispatcher (same transition points, same best-effort
 * contract) but a separate channel: push goes to the user's
 * browsers, not to a webhook URL.
 *
 * - One push per (job, event), ever. push_deliveries has a unique
 *   (job_id, event) index and the row is claimed BEFORE sending,
 *   so a re-reported transition or a re-queued job can never
 *   double-notify. (A retried job re-sends nothing — the user was
 *   already told it started; the ready/failed push follows.)
 * - Best-effort: a push failure NEVER blocks or fails the job
 *   transition. Every throw is caught, logged and swallowed; the
 *   transition's HTTP response is unaffected.
 * - Dead endpoints are pruned: a 410/404 from the push service
 *   deletes the subscription row, so a dead browser is never
 *   retried forever.
 * - No VAPID keys configured → silent no-op. The Settings toggle
 *   reports that honestly instead of pretending push works.
 * - Campaign-strict: the payload is neutral status text only
 *   (counts, scores, the exact failure reason). No creative
 *   content is added, so campaign jobs get the same pushes as
 *   any other job.
 */
class PushDispatcher
{
    public const EVENT_JOB_STARTED = 'job.started';
    public const EVENT_JOB_READY = 'job.ready';
    public const EVENT_JOB_FAILED = 'job.failed';
    public const EVENT_JOB_CANCELLED = 'job.cancelled';

    public const EVENTS = [
        self::EVENT_JOB_STARTED,
        self::EVENT_JOB_READY,
        self::EVENT_JOB_FAILED,
        self::EVENT_JOB_CANCELLED,
    ];

    /** Push title — the app name, so the phone shows who it is from. */
    public const TITLE = 'Magician Clipper';

    public static function configured(): bool
    {
        $vapid = config('services.vapid');

        return ! empty($vapid['public_key'])
            && ! empty($vapid['private_key'])
            && ! empty($vapid['subject']);
    }

    public static function publicKey(): ?string
    {
        $key = config('services.vapid.public_key');

        return is_string($key) && $key !== '' ? $key : null;
    }

    /**
     * Send one generic (non-job) push to every browser the user
     * subscribed from — re-renders, channel watches, plans,
     * accounts, broadcasts, bulk summaries, due posts, expiry.
     * Same guarantees as dispatchJobEvent: the same title/icon/
     * badge (the worker shows them), sound + vibration + default
     * lock-screen visibility (the worker sets those, not the
     * payload), 410/404 pruning, best-effort, no-op without VAPID.
     *
     * Dedupe is NOT done here: the caller (UserNotifier) claims
     * the event first via Notification::firstOrCreate on
     * dedupe_key and calls this only for a newly created row —
     * that is what makes one event occurrence send exactly one
     * push. $dedupeKey is carried into the log context (and used
     * as the tag when $tag is empty) so a send can be traced back
     * to the bell row that caused it. $title overrides the app
     * name when the event itself has a title worth showing (an
     * admin broadcast); every system event keeps the app name.
     * Never throws.
     */
    public static function dispatchUserEvent(
        User $user,
        string $event,
        string $body,
        string $url,
        string $tag,
        string $dedupeKey,
        ?string $title = null,
    ): void {
        if (! self::configured()) {
            return;
        }

        try {
            $payload = json_encode([
                'title' => $title ?? self::TITLE,
                'body' => $body,
                'icon' => '/icons/icon-192.png',
                'badge' => '/icons/icon-192.png',
                'tag' => $tag !== '' ? $tag : $dedupeKey,
                'event' => $event,
                'data' => ['url' => $url],
            ], JSON_UNESCAPED_SLASHES);
            if ($payload === false) {
                return;
            }

            self::sendToSubscriptions($user, $payload, [
                'event' => $event,
                'dedupe_key' => $dedupeKey,
            ]);
        } catch (\Throwable $e) {
            Log::warning('Web push user-event dispatch failed', [
                'user_id' => $user->id,
                'event' => $event,
                'dedupe_key' => $dedupeKey,
                'error' => $e->getMessage(),
            ]);
        }
    }

    /**
     * The shared send loop: one payload to every subscription of
     * one user, pruning dead (410/404) endpoints, never throwing.
     * Returns [attempted, succeeded, lastError].
     */
    private static function sendToSubscriptions(
        User $user,
        string $payload,
        array $context = [],
    ): array {
        $subscriptions = PushSubscription::where('user_id', $user->id)->get();
        if ($subscriptions->isEmpty()) {
            return [0, 0, null];
        }

        $vapid = [
            'subject' => config('services.vapid.subject'),
            'publicKey' => config('services.vapid.public_key'),
            'privateKey' => config('services.vapid.private_key'),
        ];
        /** @var PushSender $sender */
        $sender = app(PushSender::class);

        $attempted = 0;
        $succeeded = 0;
        $lastError = null;
        foreach ($subscriptions as $subscription) {
            $attempted++;
            try {
                $result = $sender->send(
                    $subscription->endpoint,
                    $subscription->p256dh,
                    $subscription->auth,
                    $payload,
                    $vapid,
                );
            } catch (\Throwable $e) {
                $lastError = $e->getMessage();
                Log::warning('Web push send failed', array_merge($context, [
                    'user_id' => $user->id,
                    'subscription_id' => $subscription->id,
                    'error' => $e->getMessage(),
                ]));
                continue;
            }

            if ($result['expired'] === true) {
                // 410/404: the browser unsubscribed or the push
                // service dropped it. Prune so it is never
                // retried — the user can re-enable from Settings.
                $subscription->delete();
                continue;
            }
            if ($result['success'] === true) {
                $succeeded++;
            } else {
                $lastError = $result['reason'];
            }
        }

        return [$attempted, $succeeded, $lastError];
    }

    /**
     * Send one push per (job, event) to every browser the job owner
     * subscribed from. $reason is the exact failure/cancel reason
     * for the failed/cancelled bodies; ignored for other events.
     * Never throws.
     */
    public static function dispatchJobEvent(
        ProcessingJob $job,
        string $event,
        ?string $reason = null,
    ): void {
        if (! in_array($event, self::EVENTS, true)) {
            return;
        }
        $user = $job->user;
        if ($user === null) {
            return;
        }
        if (! self::configured()) {
            return;
        }

        try {
            // Claim the (job, event) row first: whoever claims it
            // sends; anyone else (a duplicate worker report, a
            // re-queued run) finds it already claimed and stops.
            try {
                $delivery = PushDelivery::firstOrCreate(
                    ['job_id' => $job->id, 'event' => $event],
                    [
                        'subscriptions_attempted' => 0,
                        'subscriptions_succeeded' => 0,
                    ],
                );
            } catch (QueryException $e) {
                // Lost a race with a concurrent claim — already sent.
                return;
            }
            if (! $delivery->wasRecentlyCreated) {
                return;
            }

            $payload = json_encode(self::payloadFor($job, $event, $reason), JSON_UNESCAPED_SLASHES);
            if ($payload === false) {
                $delivery->update(['error' => 'Push payload could not be encoded.']);

                return;
            }

            [$attempted, $succeeded, $lastError] = self::sendToSubscriptions($user, $payload, [
                'job_id' => $job->id,
                'event' => $event,
            ]);

            $delivery->update([
                'subscriptions_attempted' => $attempted,
                'subscriptions_succeeded' => $succeeded,
                'error' => $succeeded === $attempted ? null : $lastError,
            ]);
        } catch (\Throwable $e) {
            // Push never breaks the caller's request.
            Log::warning('Web push dispatch failed', [
                'job_id' => $job->id,
                'event' => $event,
                'error' => $e->getMessage(),
            ]);
        }
    }

    /**
     * The payload the service worker shows. Title is always the app
     * name (with the Clipper logo as the icon — the worker sets it);
     * the body carries the reason; data.url is where a tap goes.
     * Neutral status text only — nothing creative, nothing extra.
     */
    public static function payloadFor(
        ProcessingJob $job,
        string $event,
        ?string $reason = null,
    ): array {
        $body = match ($event) {
            self::EVENT_JOB_STARTED => "Job #{$job->id} — your clips are being made now.",
            self::EVENT_JOB_READY => self::readyBody($job),
            self::EVENT_JOB_FAILED => "Job #{$job->id} failed — ".self::shortReason(
                $reason ?? $job->error_message ?? 'No reason was reported.'
            ),
            self::EVENT_JOB_CANCELLED => "Job #{$job->id} was cancelled."
                .($reason !== null && $reason !== '' ? " {$reason}" : ''),
            default => "Job #{$job->id} updated.",
        };

        return [
            'title' => self::TITLE,
            'body' => $body,
            'icon' => '/icons/icon-192.png',
            'badge' => '/icons/icon-192.png',
            'tag' => "clipper-job-{$job->id}",
            'event' => $event,
            'data' => [
                'url' => "/jobs/{$job->id}",
                'jobId' => $job->id,
            ],
        ];
    }

    private static function readyBody(ProcessingJob $job): string
    {
        $count = $job->clips()->count();
        $best = $job->clips()->whereNotNull('score')->max('score');
        $bestViral = $best === null ? null : (int) round(((float) $best) * 100);
        $clips = $count === 1 ? '1 clip' : "{$count} clips";
        $score = $bestViral === null ? '' : " — best viral score {$bestViral}";

        return "Job #{$job->id} ready — {$clips}{$score}.";
    }

    /** Push bodies are short; keep the exact reason, truncated. */
    private static function shortReason(string $reason): string
    {
        $reason = trim(preg_replace('/\s+/', ' ', $reason) ?? $reason);

        return mb_strlen($reason) > 180 ? mb_substr($reason, 0, 177).'...' : $reason;
    }
}
