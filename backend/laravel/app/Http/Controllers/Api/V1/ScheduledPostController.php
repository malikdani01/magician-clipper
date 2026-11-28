<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\Clip;
use App\Models\ScheduledPost;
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
        $query = ScheduledPost::with('clip')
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
     */
    public function store(Request $request)
    {
        $validated = $request->validate([
            'clip_id' => ['required', 'integer', 'exists:clips,id'],
            'platform' => ['required', 'string', Rule::in(ScheduledPost::PLATFORMS)],
            'scheduled_at' => ['required', 'date', 'after:now'],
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
     * are. A new schedule time must be in the future.
     */
    public function update(Request $request, ScheduledPost $scheduledPost)
    {
        if ($scheduledPost->user_id !== $request->user()->id) {
            return response()->json([
                'error' => 'forbidden',
                'message' => 'You do not own this scheduled post.',
            ], 403);
        }
        if ($scheduledPost->status !== ScheduledPost::STATUS_SCHEDULED) {
            return response()->json([
                'error' => 'validation_error',
                'message' => 'Only a scheduled post can be changed — this one is already '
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
        ]);

        if (isset($validated['scheduled_at'])) {
            $scheduledPost->scheduled_at = $validated['scheduled_at'];
        }
        if (isset($validated['status'])) {
            $scheduledPost->status = $validated['status'];
        }
        $scheduledPost->save();

        return response()->json(['scheduled_post' => $scheduledPost->fresh()->toUserArray()]);
    }
}
