<?php

namespace App\Support;

use App\Models\Notification;
use App\Models\ProcessingJob;
use Illuminate\Support\Facades\Log;

/**
 * Full notification coverage (2026-12-06): the bulk anti-spam
 * rule. One storeBulkLinks call (up to 5 links) would otherwise
 * fire up to 15 per-job pushes + bell rows for a single user
 * action — started/ready/failed per job. Instead:
 *
 * - While any job of the batch is still in flight, NO per-job
 *   notification fires for any job in the batch (the callers —
 *   MuseJobController::updateStatus and both cancel paths —
 *   check isBulkGroup() first and skip their per-job bell + push).
 * - When the LAST job of the batch lands in a terminal state
 *   (completed / failed / cancelled), ONE summary push + bell
 *   goes to the owner: "N links finished — X clips ready,
 *   Y failed" (+ the first failure reason when Y > 0, + a
 *   cancelled count when any job was cancelled).
 * - A batch of ONE link is not a bulk group (isBulkGroup is
 *   false) and keeps normal per-job notifications. Jobs made
 *   before this deploy have no bulk_group_id and are unaffected.
 * - Webhooks are NOT summarised — they are a separate
 *   user-configured channel and keep firing per job.
 *
 * Dedupe: the summary's dedupe_key is "bulk_finished:{group}".
 * A retried job (failed → queued → completed) cannot re-send
 * it — the user was already told the batch finished.
 */
class BulkJobNotifier
{
    /** The states that count as "finished" for a batch member. */
    private const FINISHED_STATES = [
        ProcessingJob::STATE_COMPLETED,
        ProcessingJob::STATE_FAILED,
        ProcessingJob::STATE_CANCELLED,
    ];

    /** True when the job belongs to a multi-job bulk batch. */
    public static function isBulkGroup(ProcessingJob $job): bool
    {
        if ($job->bulk_group_id === null || $job->bulk_group_id === '') {
            return false;
        }

        return ProcessingJob::where('bulk_group_id', $job->bulk_group_id)->count() > 1;
    }

    /**
     * If every job of the batch is finished, send the ONE summary
     * to the owner. Safe to call on every transition of a batch
     * member — it no-ops until the last one lands. Never throws.
     */
    public static function maybeDispatchSummary(ProcessingJob $job): void
    {
        try {
            if ($job->bulk_group_id === null || $job->bulk_group_id === '') {
                return;
            }

            $group = ProcessingJob::where('bulk_group_id', $job->bulk_group_id)
                ->orderBy('id')
                ->get();
            if ($group->count() <= 1) {
                return;
            }

            $finished = $group->filter(
                fn (ProcessingJob $j) => in_array($j->state, self::FINISHED_STATES, true)
            );
            if ($finished->count() !== $group->count()) {
                return;
            }

            $owner = $job->user;
            if ($owner === null) {
                return;
            }

            $ready = $group->where('state', ProcessingJob::STATE_COMPLETED)->count();
            $failed = $group->where('state', ProcessingJob::STATE_FAILED)->count();
            $cancelled = $group->where('state', ProcessingJob::STATE_CANCELLED)->count();
            $total = $group->count();

            $body = "{$total} links finished — {$ready} clips ready, {$failed} failed";
            if ($cancelled > 0) {
                $body .= ", {$cancelled} cancelled";
            }
            $body .= '.';
            if ($failed > 0) {
                $firstFailure = $group
                    ->firstWhere('state', ProcessingJob::STATE_FAILED);
                $reason = $firstFailure?->error_message;
                if (is_string($reason) && trim($reason) !== '') {
                    $reason = trim(preg_replace('/\s+/', ' ', $reason) ?? $reason);
                    if (mb_strlen($reason) > 180) {
                        $reason = mb_substr($reason, 0, 177).'...';
                    }
                    $body .= " First failure: {$reason}";
                }
            }

            UserNotifier::notify(
                $owner,
                Notification::TYPE_BULK_FINISHED,
                'Bulk job finished',
                $body,
                '/jobs',
                "bulk_finished:{$job->bulk_group_id}",
                null,
                "clipper-bulk-{$job->bulk_group_id}",
            );
        } catch (\Throwable $e) {
            Log::warning('Bulk summary notification failed', [
                'job_id' => $job->id,
                'bulk_group_id' => $job->bulk_group_id,
                'error' => $e->getMessage(),
            ]);
        }
    }
}
