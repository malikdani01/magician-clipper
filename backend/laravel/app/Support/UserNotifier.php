<?php

namespace App\Support;

use App\Models\Notification;
use App\Models\User;
use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\Log;

/**
 * Full notification coverage (2026-12-06): the ONE place generic
 * (non-job) events turn into a bell row + a push. Job events keep
 * their existing code untouched (PushDispatcher::dispatchJobEvent
 * + the firstOrCreate blocks in MuseJobController) — this helper
 * is for everything else: re-renders, channel watches, plans,
 * accounts, bulk summaries, due posts, plan expiry.
 *
 * - One bell row + one push per (user, dedupe_key), ever. The row
 *   is claimed FIRST via firstOrCreate; the push is sent ONLY
 *   when the row was newly created, so a retried check, a
 *   re-reported re-render or a repeated sweep can never notify
 *   twice. (A race that loses the unique-index claim also sends
 *   nothing — the winner already sent.)
 * - Best-effort: a notification failure NEVER breaks the main
 *   flow. Every throw is caught, logged and swallowed.
 * - The push itself goes through PushDispatcher::dispatchUserEvent
 *   (same title/icon/badge, same sound/vibration/lock-screen
 *   behaviour as job pushes, same 410/404 pruning, same no-op
 *   without VAPID keys). The master toggle is the subscription
 *   itself: a user with no PushSubscription rows gets the bell
 *   row only, exactly like job events.
 * - Strict scoping: the caller passes the exact user the event
 *   belongs to; nothing here ever fans out to anyone else.
 */
class UserNotifier
{
    /**
     * Bell row + push for one user. $dedupeKey must identify one
     * event occurrence (e.g. "rerender_ready:42",
     * "plan_approved:17") — a second call with the same key is a
     * no-op. Returns true when a new notification was created
     * (and a push attempted).
     */
    public static function notify(
        User $user,
        string $type,
        string $title,
        string $body,
        ?string $link,
        string $dedupeKey,
        ?int $jobId = null,
        ?string $pushTag = null,
        ?string $pushTitle = null,
    ): bool {
        try {
            try {
                $notification = Notification::firstOrCreate(
                    ['user_id' => $user->id, 'dedupe_key' => $dedupeKey],
                    [
                        'job_id' => $jobId,
                        'type' => $type,
                        'title' => $title,
                        'body' => $body,
                        'link' => $link,
                    ],
                );
            } catch (QueryException $e) {
                // Lost a race with a concurrent claim — the winner
                // already notified. Never break the caller.
                return false;
            }
            if (! $notification->wasRecentlyCreated) {
                return false;
            }

            PushDispatcher::dispatchUserEvent(
                $user,
                $type,
                $body,
                $link ?? '/',
                $pushTag ?? 'clipper-'.str_replace('_', '-', $type),
                $dedupeKey,
                $pushTitle,
            );

            return true;
        } catch (\Throwable $e) {
            Log::warning('User notification failed', [
                'user_id' => $user->id,
                'type' => $type,
                'dedupe_key' => $dedupeKey,
                'error' => $e->getMessage(),
            ]);

            return false;
        }
    }
}
