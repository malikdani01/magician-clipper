<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\Clip;
use App\Models\ConnectedAccount;
use App\Models\ScheduledPost;
use App\Support\PlatformPosting;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

/**
 * Batch 18 — Workflow (2026-11-28): the posting calendar / queue.
 * Scheduling side ONLY — no auto-posting anywhere in this
 * controller (or anywhere else in the app): rows record the user's
 * own plan to post a Ready clip on a platform at a future time.
 * The user posts it themselves and marks the row Posted, or
 * Cancels it. Every action is owner-scoped: a user can only see,
 * create or change their own rows, and only for clips from their
 * own Ready jobs.
 *
 * Batch 26 (2026-12-01): the queue gained a real Post-now path.
 * A row may carry connected_account_id (the account it should go
 * out on). POST /scheduled-posts/{id}/post-now attempts the post
 * through PlatformPosting — gated behind a connected account and
 * a configured developer app — and records the outcome honestly
 * on the row: success → posted + post_reference; failure → failed
 * + the exact reason in post_error (retryable from 'failed').
 * Nothing is ever auto-posted: a row whose time comes does not
 * post itself; only the user's own Post-now / Mark-posted /
 * Cancel actions change its state.
 */
class ScheduledPostController extends Controller
{
    /**
     * GET /api/v1/scheduled-posts — my queue, newest first.
     * ?status=scheduled|posted|cancelled filters by status;
     * ?job_id=N limits to schedules for clips of that job (the job
     * page's per-clip chips); ?upcoming=1 returns only the single
     * next scheduled post (the Dashboard card).
     */
    public function index(Request $request)
    {
        $query = ScheduledPost::with(['clip', 'connectedAccount'])
            ->where('user_id', $request->user()->id);

        if ($request->filled('status')) {
            $query->where('status', $request->input('status'));
        }
        if ($request->filled('job_id')) {
            $query->whereHas('clip', fn ($q) => $q->where('job_id', (int) $request->input('job_id')));
        }

        if ($request->boolean('upcoming')) {
            $next = (clone $query)
                ->where('status', ScheduledPost::STATUS_SCHEDULED)
                ->where('scheduled_at', '>=', now())
                ->orderBy('scheduled_at')
                ->first();

            return response()->json([
                'scheduled_posts' => $next ? [$next->toUserArray()] : [],
            ]);
        }

        $posts = $query->orderBy('scheduled_at')->get();

        return response()->json([
            'scheduled_posts' => $posts->map(fn (ScheduledPost $p) => $p->toUserArray())->all(),
        ]);
    }

    /**
     * POST /api/v1/scheduled-posts — schedule one Ready clip on one
     * platform at a future time. One active schedule per clip per
     * platform: a second 'scheduled' row for the same clip +
     * platform is a 422 (reschedule the existing one instead).
     * Batch 26: an optional connected_account_id attaches the
     * account the post should go out on — it must belong to the
     * user AND match the platform (422 otherwise).
     */
    public function store(Request $request)
    {
        $validated = $request->validate([
            'clip_id' => ['required', 'integer', 'exists:clips,id'],
            'platform' => ['required', 'string', Rule::in(ScheduledPost::PLATFORMS)],
            'scheduled_at' => ['required', 'date', 'after:now'],
            'connected_account_id' => ['sometimes', 'nullable', 'integer', 'exists:connected_accounts,id'],
        ]);

        $clip = Clip::with('job')->findOrFail($validated['clip_id']);
        if ($clip->job === null || $clip->job->user_id !== $request->user()->id) {
            return response()->json([
                'error' => 'forbidden',
                'message' => 'You do not own this clip.',
            ], 403);
        }
        if ($clip->status !== Clip::STATUS_READY) {
            return response()->json([
                'error' => 'validation_error',
                'message' => 'Only a Ready clip can be scheduled for posting.',
            ], 422);
        }
        if (($accountError = $this->checkAccount($request, $validated)) !== null) {
            return $accountError;
        }
        $existing = ScheduledPost::where('clip_id', $clip->id)
            ->where('platform', $validated['platform'])
            ->where('status', ScheduledPost::STATUS_SCHEDULED)
            ->exists();
        if ($existing) {
            return response()->json([
                'error' => 'validation_error',
                'message' => 'This clip is already scheduled on '
                    . ($validated['platform'] === 'tiktok' ? 'TikTok' : 'Instagram')
                    . ' — reschedule or cancel that entry first.',
            ], 422);
        }

        $post = ScheduledPost::create([
            'user_id' => $request->user()->id,
            'clip_id' => $clip->id,
            'connected_account_id' => $validated['connected_account_id'] ?? null,
            'platform' => $validated['platform'],
            'scheduled_at' => $validated['scheduled_at'],
            'status' => ScheduledPost::STATUS_SCHEDULED,
        ]);

        return response()->json(['scheduled_post' => $post->fresh()->toUserArray()], 201);
    }

    /**
     * PATCH /api/v1/scheduled-posts/{scheduledPost} — reschedule
     * (a new future time, status stays scheduled) and/or mark the
     * row Posted / Cancelled. Only a row still 'scheduled' can
     * change: posted / cancelled rows are history and stay as they
     * are. A new schedule time must be in the future. Batch 26: a
     * 'scheduled' or 'failed' row can also (re)attach a connected
     * account (same ownership + platform checks as store); a
     * 'failed' row can be rescheduled back to 'scheduled' so a
     * fixed account can be retried.
     */
    public function update(Request $request, ScheduledPost $scheduledPost)
    {
        if ($scheduledPost->user_id !== $request->user()->id) {
            return response()->json([
                'error' => 'forbidden',
                'message' => 'You do not own this scheduled post.',
            ], 403);
        }
        if (! in_array($scheduledPost->status, [
            ScheduledPost::STATUS_SCHEDULED,
            ScheduledPost::STATUS_FAILED,
        ], true)) {
            return response()->json([
                'error' => 'validation_error',
                'message' => 'Only a scheduled or failed post can be changed — this one is already '
                    . $scheduledPost->status . '.',
            ], 422);
        }

        $validated = $request->validate([
            'scheduled_at' => ['sometimes', 'date', 'after:now'],
            'status' => ['sometimes', 'string', Rule::in([
                ScheduledPost::STATUS_SCHEDULED,
                ScheduledPost::STATUS_POSTED,
                ScheduledPost::STATUS_CANCELLED,
            ])],
            'connected_account_id' => ['sometimes', 'nullable', 'integer', 'exists:connected_accounts,id'],
        ]);

        if (($accountError = $this->checkAccount($request, array_merge(
            ['platform' => $scheduledPost->platform],
            $validated,
        ))) !== null) {
            return $accountError;
        }

        if (isset($validated['scheduled_at'])) {
            $scheduledPost->scheduled_at = $validated['scheduled_at'];
        }
        if (isset($validated['status'])) {
            $scheduledPost->status = $validated['status'];
            // Rescheduling a failed row clears the stale failure so
            // the queue reads clean again; the attempt history is
            // kept in post_attempted_at.
            if ($validated['status'] === ScheduledPost::STATUS_SCHEDULED) {
                $scheduledPost->post_error = null;
                $scheduledPost->post_reference = null;
            }
        }
        if (array_key_exists('connected_account_id', $validated)) {
            $scheduledPost->connected_account_id = $validated['connected_account_id'];
        }
        $scheduledPost->save();

        return response()->json(['scheduled_post' => $scheduledPost->fresh()->toUserArray()]);
    }

    /**
     * POST /api/v1/scheduled-posts/{scheduledPost}/post-now —
     * the user's explicit "post it now" for one row. Only a
     * 'scheduled' or 'failed' row, only a Ready clip, only through
     * the row's attached account (or 422 account_not_connected).
     * The attempt is recorded honestly on the row: success →
     * posted + posted_at + post_reference; failure → failed +
     * post_error (the exact reason) + post_attempted_at. The user
     * can retry Post now from 'failed'.
     */
    public function postNow(Request $request, ScheduledPost $scheduledPost)
    {
        if ($scheduledPost->user_id !== $request->user()->id) {
            return response()->json([
                'error' => 'forbidden',
                'message' => 'You do not own this scheduled post.',
            ], 403);
        }
        if (! $scheduledPost->canPostNow()) {
            return response()->json([
                'error' => 'validation_error',
                'message' => 'Only a scheduled or failed post can be posted now — this one is already '
                    . $scheduledPost->status . '.',
            ], 422);
        }

        $account = $scheduledPost->connectedAccount;
        if ($account === null) {
            return response()->json([
                'error' => PlatformPosting::ERROR_ACCOUNT_NOT_CONNECTED,
                'message' => 'No '.ConnectedAccount::label($scheduledPost->platform)
                    .' account is attached to this post — pick one on the schedule page or connect an account first.',
            ], 422);
        }

        $scheduledPost->loadMissing('clip.job');
        $result = PlatformPosting::attempt($scheduledPost, $account);

        $scheduledPost->post_attempted_at = now();
        if ($result['ok']) {
            $scheduledPost->status = ScheduledPost::STATUS_POSTED;
            $scheduledPost->posted_at = now();
            $scheduledPost->post_error = null;
            $scheduledPost->post_reference = $result['reference'];
        } else {
            $scheduledPost->status = ScheduledPost::STATUS_FAILED;
            $scheduledPost->post_error = $result['message'];
            $scheduledPost->post_reference = null;
        }
        $scheduledPost->save();

        if (! $result['ok']) {
            return response()->json([
                'error' => $result['error'],
                'message' => $result['message'],
                'scheduled_post' => $scheduledPost->fresh()->toUserArray(),
            ], 422);
        }

        return response()->json([
            'scheduled_post' => $scheduledPost->fresh()->toUserArray(),
            'message' => $result['message'],
        ]);
    }

    /**
     * Validate an attached connected_account_id: it must belong to
     * the user AND match the row's platform. Null = no account
     * (allowed — scheduling without one still works; Post now then
     * refuses honestly). Returns a 422 response or null.
     */
    private function checkAccount(Request $request, array $validated): ?\Illuminate\Http\JsonResponse
    {
        if (empty($validated['connected_account_id'])) {
            return null;
        }

        $account = ConnectedAccount::find($validated['connected_account_id']);
        if ($account === null || $account->user_id !== $request->user()->id) {
            return response()->json([
                'error' => 'forbidden',
                'message' => 'You do not own this connected account.',
            ], 403);
        }
        if ($account->platform !== $validated['platform']) {
            return response()->json([
                'error' => 'validation_error',
                'message' => 'The selected account is for '.ConnectedAccount::label($account->platform)
                    .' — pick a '.ConnectedAccount::label($validated['platform']).' account for this post.',
            ], 422);
        }

        return null;
    }
}
