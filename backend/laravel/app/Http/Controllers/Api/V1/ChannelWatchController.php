<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\ChannelWatch;
use App\Models\Project;
use App\Support\ChannelWatchService;
use App\Support\JobSettingsRules;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

/**
 * Batch 25 (2026-12-01): channel watch.
 *
 * A watch polls a channel's public feed (YouTube RSS; TikTok via
 * tikwm) and auto-creates a job in the chosen project when a new
 * video appears. Creation resolves the pasted URL to a channel id
 * (YouTube) or @handle (TikTok) first — an unresolvable link is a
 * 422, never a watch that can never fire. Manual "Check now" has
 * a 5-minute cooldown per watch (the automatic interval is 30+
 * minutes, set by check_interval_minutes).
 */
class ChannelWatchController extends Controller
{
    /** GET /api/v1/channel-watches — my watches, newest first. */
    public function index(Request $request)
    {
        $watches = ChannelWatch::where('user_id', $request->user()->id)
            ->latest()
            ->get();

        return response()->json([
            'watches' => $watches->map(fn ($w) => $w->toUserArray())->all(),
        ]);
    }

    /** GET /api/v1/channel-watches/{watch} — one watch + its recent detections. */
    public function show(Request $request, ChannelWatch $watch)
    {
        if ($watch->user_id !== $request->user()->id) {
            return response()->json(['error' => 'not_found', 'message' => 'No such watch.'], 404);
        }

        return response()->json([
            'watch' => $watch->toUserArray(),
            'detections' => $watch->detections()->latest()->limit(20)->get()
                ->map(fn ($d) => $d->toUserArray())->all(),
        ]);
    }

    /**
     * POST /api/v1/channel-watches — create a watch. Body:
     * channel_url, project_id, and the job settings the auto-jobs
     * are built from (platform, aspect_ratio, clip_count,
     * duration_mode, duration_seconds, duration_min/max_seconds,
     * captions_enabled). The settings validate against the same
     * rules as job creation, so a watch can never hold settings a
     * real job would reject.
     */
    public function store(Request $request)
    {
        $validated = $request->validate([
            'channel_url' => ['required', 'string', 'max:1000'],
            'project_id' => ['required', 'integer', 'exists:projects,id'],
            'check_interval_minutes' => ['sometimes', 'integer', 'min:'.ChannelWatch::MIN_CHECK_INTERVAL_MINUTES, 'max:1440'],
        ] + JobSettingsRules::rules());

        $user = $request->user();
        $project = Project::findOrFail($validated['project_id']);
        if (! $project->userCanEdit($user)) {
            return response()->json(['error' => 'forbidden', 'message' => 'You cannot create jobs in this project.'], 403);
        }

        // The channel's platform (youtube/tiktok — the SOURCE) and
        // the job's platform (tiktok/instagram — the clip's
        // DESTINATION) are different axes: a YouTube channel watch
        // legitimately makes TikTok clips. No match is required.
        $parsed = ChannelWatchService::parseChannelUrl($validated['channel_url']);
        if ($parsed === null) {
            return response()->json([
                'error' => 'validation_error',
                'message' => 'That is not a YouTube channel or TikTok profile link. Paste a youtube.com/@handle, youtube.com/channel/UC… or tiktok.com/@handle link.',
            ], 422);
        }
        $resolved = ChannelWatchService::resolveChannel($parsed['platform'], $validated['channel_url']);
        if (! $resolved['ok']) {
            return response()->json(['error' => 'validation_error', 'message' => $resolved['error']], 422);
        }

        $existing = ChannelWatch::where('user_id', $user->id)
            ->where('channel_ref', $resolved['channel_ref'])
            ->where('platform', $parsed['platform'])
            ->first();
        if ($existing !== null) {
            return response()->json([
                'error' => 'validation_error',
                'message' => 'You already watch this channel.',
            ], 422);
        }

        $settings = collect($validated)
            ->only(array_keys(JobSettingsRules::rules()))
            ->all();

        $watch = ChannelWatch::create([
            'user_id' => $user->id,
            'project_id' => $project->id,
            'platform' => $parsed['platform'],
            'channel_url' => trim($validated['channel_url']),
            'channel_ref' => $resolved['channel_ref'],
            'channel_title' => $resolved['channel_title'] ?? $resolved['channel_ref'],
            'job_settings' => $settings,
            'check_interval_minutes' => $validated['check_interval_minutes'] ?? 60,
            'status' => ChannelWatch::STATUS_ACTIVE,
        ]);

        return response()->json(['watch' => $watch->fresh()->toUserArray()], 201);
    }

    /**
     * POST /api/v1/channel-watches/{watch}/check — check now
     * (manual). 5-minute cooldown per watch; the automatic
     * interval still applies to scheduled checks.
     */
    public function check(Request $request, ChannelWatch $watch)
    {
        if ($watch->user_id !== $request->user()->id) {
            return response()->json(['error' => 'not_found', 'message' => 'No such watch.'], 404);
        }
        if ($watch->status !== ChannelWatch::STATUS_ACTIVE) {
            return response()->json([
                'error' => 'invalid_state',
                'message' => 'This watch is paused — resume it before checking.',
            ], 422);
        }
        if ($watch->last_checked_at !== null
            && $watch->last_checked_at->diffInMinutes(now()) < ChannelWatchService::MANUAL_COOLDOWN_MINUTES) {
            return response()->json([
                'error' => 'rate_limited',
                'message' => 'This watch was just checked — wait a few minutes before checking again.',
            ], 429);
        }

        $result = ChannelWatchService::checkWatch($watch->fresh(), true);

        return response()->json([
            'watch' => $watch->fresh()->toUserArray(),
            'result' => $result,
        ]);
    }

    /**
     * PATCH /api/v1/channel-watches/{watch} — pause / resume, or
     * change the check interval.
     */
    public function update(Request $request, ChannelWatch $watch)
    {
        if ($watch->user_id !== $request->user()->id) {
            return response()->json(['error' => 'not_found', 'message' => 'No such watch.'], 404);
        }

        $validated = $request->validate([
            'status' => ['sometimes', 'string', Rule::in([ChannelWatch::STATUS_ACTIVE, ChannelWatch::STATUS_PAUSED])],
            'check_interval_minutes' => ['sometimes', 'integer', 'min:'.ChannelWatch::MIN_CHECK_INTERVAL_MINUTES, 'max:1440'],
        ]);
        $watch->update($validated);

        return response()->json(['watch' => $watch->fresh()->toUserArray()]);
    }

    /** DELETE /api/v1/channel-watches/{watch} — delete the watch (its detections go with it). */
    public function destroy(Request $request, ChannelWatch $watch)
    {
        if ($watch->user_id !== $request->user()->id) {
            return response()->json(['error' => 'not_found', 'message' => 'No such watch.'], 404);
        }
        $watch->delete();

        return response()->json(['deleted' => true]);
    }
}
