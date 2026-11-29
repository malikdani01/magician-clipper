<?php

namespace App\Support;

use App\Models\Clip;
use App\Models\ProcessingJob;
use App\Models\User;
use App\Models\WebhookDelivery;
use App\Models\WebhookSubscription;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;

/**
 * Batch 20 (2026-11-29): fire a user's webhooks when a job turns
 * Ready/Failed or a clip is uploaded Ready.
 *
 * - Delivery is SYNCHRONOUS, in the same request that reports the
 *   transition (the worker's status call / clip upload). There is
 *   no queue worker on Render Free to do it later, so synchronous
 *   delivery is the honest design — the delivery log records the
 *   real outcome either way.
 * - Every delivery is HMAC-SHA256 signed with the subscription's
 *   secret (X-Magician-Signature: sha256=<hex of the raw body>).
 *   The secret is never logged.
 * - A failed delivery (non-2xx or network error) is retried ONCE;
 *   both attempts are recorded in webhook_deliveries.
 * - A webhook failure NEVER breaks the caller's request: every
 *   failure is caught, logged and recorded, and dispatch returns
 *   normally. A job with no active subscriptions for the event
 *   costs one query and nothing else.
 */
class WebhookDispatcher
{
    public const EVENTS = ['job.ready', 'job.failed', 'clip.ready'];

    public const EVENT_JOB_READY = 'job.ready';
    public const EVENT_JOB_FAILED = 'job.failed';
    public const EVENT_CLIP_READY = 'clip.ready';

    /** Retried once: at most two attempts per event per subscription. */
    public const MAX_ATTEMPTS = 2;

    /** Seconds a subscriber has to answer before the attempt fails. */
    public const TIMEOUT_SECONDS = 10;

    public static function dispatchJobEvent(ProcessingJob $job, string $event): void
    {
        if (! in_array($event, [self::EVENT_JOB_READY, self::EVENT_JOB_FAILED], true)) {
            return;
        }
        $user = $job->user;
        if ($user === null) {
            return;
        }
        $clips = $job->clips()->orderBy('id')->get()->map(fn ($clip) => [
            'id' => $clip->id,
            'title' => $clip->title,
            'status' => $clip->status,
            'start_seconds' => $clip->start_seconds,
            'end_seconds' => $clip->end_seconds,
            'duration_seconds' => $clip->duration_seconds,
            'download_url' => url("/api/v1/clips/{$clip->id}/download"),
        ])->all();

        self::dispatch($event, $user, [
            'event' => $event,
            'delivered_at' => now()->toIso8601String(),
            'job' => [
                'id' => $job->id,
                'project_id' => $job->project_id,
                'status' => $job->publicStatus(),
                'error_message' => $job->error_message,
                'clip_count' => count($clips),
                'api_url' => url("/api/v1/jobs/{$job->id}"),
                'clips' => $clips,
            ],
            'clip' => null,
        ], $job->id, null);
    }

    public static function dispatchClipEvent(Clip $clip): void
    {
        $job = $clip->job;
        $user = $job?->user ?? $clip->project?->user;
        if ($user === null) {
            return;
        }

        self::dispatch(self::EVENT_CLIP_READY, $user, [
            'event' => self::EVENT_CLIP_READY,
            'delivered_at' => now()->toIso8601String(),
            'job' => $job === null ? null : [
                'id' => $job->id,
                'project_id' => $job->project_id,
                'status' => $job->publicStatus(),
                'api_url' => url("/api/v1/jobs/{$job->id}"),
            ],
            'clip' => [
                'id' => $clip->id,
                'job_id' => $clip->job_id,
                'title' => $clip->title,
                'status' => $clip->status,
                'start_seconds' => $clip->start_seconds,
                'end_seconds' => $clip->end_seconds,
                'duration_seconds' => $clip->duration_seconds,
                'download_url' => url("/api/v1/clips/{$clip->id}/download"),
            ],
        ], $clip->job_id, $clip->id);
    }

    /**
     * The signature a subscriber verifies: HMAC-SHA256 of the raw
     * JSON body with the subscription secret. Header form:
     * sha256=<lowercase hex>.
     */
    public static function signature(string $secret, string $body): string
    {
        return 'sha256='.hash_hmac('sha256', $body, $secret);
    }

    private static function dispatch(
        string $event,
        User $user,
        array $payload,
        ?int $jobId,
        ?int $clipId,
    ): void {
        try {
            $subscriptions = WebhookSubscription::where('user_id', $user->id)
                ->where('active', true)
                ->get()
                ->filter(fn ($sub) => in_array($event, $sub->events ?? [], true));

            foreach ($subscriptions as $subscription) {
                self::deliver($subscription, $event, $payload, $jobId, $clipId);
            }
        } catch (\Throwable $e) {
            // Webhooks never break the caller's request.
            Log::warning('Webhook dispatch failed', [
                'event' => $event,
                'user_id' => $user->id,
                'error' => $e->getMessage(),
            ]);
        }
    }

    private static function deliver(
        WebhookSubscription $subscription,
        string $event,
        array $payload,
        ?int $jobId,
        ?int $clipId,
    ): void {
        $body = json_encode($payload, JSON_UNESCAPED_SLASHES);
        if ($body === false) {
            return;
        }
        $signature = self::signature($subscription->secret, $body);

        for ($attempt = 1; $attempt <= self::MAX_ATTEMPTS; $attempt++) {
            $statusCode = null;
            $responseBody = null;
            $error = null;
            try {
                $response = Http::timeout(self::TIMEOUT_SECONDS)
                    ->withHeaders([
                        'X-Magician-Event' => $event,
                        'X-Magician-Signature' => $signature,
                        'X-Magician-Delivery' => $subscription->id.'-'.$jobId.'-'.$clipId.'-'.$attempt,
                    ])
                    ->withBody($body, 'application/json')
                    ->post($subscription->url);
                $statusCode = $response->status();
                $responseBody = mb_substr($response->body(), 0, 500);
                if ($response->successful()) {
                    self::record($subscription, $event, $jobId, $clipId, $attempt, $statusCode, $responseBody, null);
                    $subscription->update(['last_delivery_at' => now()]);

                    return;
                }
                $error = "Subscriber returned HTTP {$statusCode}.";
            } catch (\Throwable $e) {
                $error = $e->getMessage();
            }

            self::record($subscription, $event, $jobId, $clipId, $attempt, $statusCode, $responseBody, $error);
            // Attempt 1 failed: one retry. Attempt 2 failed: done —
            // the failure stands in the delivery log.
        }
    }

    private static function record(
        WebhookSubscription $subscription,
        string $event,
        ?int $jobId,
        ?int $clipId,
        int $attempt,
        ?int $statusCode,
        ?string $responseBody,
        ?string $error,
    ): void {
        try {
            WebhookDelivery::create([
                'webhook_subscription_id' => $subscription->id,
                'event' => $event,
                'job_id' => $jobId,
                'clip_id' => $clipId,
                'attempt' => $attempt,
                'status_code' => $statusCode,
                'response_body' => $responseBody,
                'error' => $error,
                'delivered_at' => now(),
            ]);
        } catch (\Throwable $e) {
            Log::warning('Webhook delivery could not be recorded', [
                'subscription_id' => $subscription->id,
                'error' => $e->getMessage(),
            ]);
        }
    }
}
