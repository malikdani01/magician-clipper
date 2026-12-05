<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use InvalidArgumentException;

class ProcessingJob extends Model
{
    use HasFactory;

    // Job states (spec §11). Keep in sync with the video-engine states in
    // services/video-engine — Laravel is the source of truth for job records.
    public const STATE_UPLOADED = 'uploaded';
    public const STATE_QUEUED = 'queued';
    public const STATE_PROBING = 'probing';
    public const STATE_EXTRACTING_AUDIO = 'extracting_audio';
    public const STATE_TRANSCRIBING = 'transcribing';
    public const STATE_DETECTING_SCENES = 'detecting_scenes';
    public const STATE_ANALYZING = 'analyzing';
    public const STATE_SELECTING_CLIPS = 'selecting_clips';
    public const STATE_RENDERING = 'rendering';
    public const STATE_CAPTIONING = 'captioning';
    public const STATE_VALIDATING = 'validating';
    public const STATE_COMPLETED = 'completed';
    public const STATE_FAILED = 'failed';
    public const STATE_CANCELLING = 'cancelling';
    public const STATE_CANCELLED = 'cancelled';

    public const STATES = [
        self::STATE_UPLOADED,
        self::STATE_QUEUED,
        self::STATE_PROBING,
        self::STATE_EXTRACTING_AUDIO,
        self::STATE_TRANSCRIBING,
        self::STATE_DETECTING_SCENES,
        self::STATE_ANALYZING,
        self::STATE_SELECTING_CLIPS,
        self::STATE_RENDERING,
        self::STATE_CAPTIONING,
        self::STATE_VALIDATING,
        self::STATE_COMPLETED,
        self::STATE_FAILED,
        self::STATE_CANCELLING,
        self::STATE_CANCELLED,
    ];

    public const TERMINAL_STATES = [
        self::STATE_COMPLETED,
        self::STATE_CANCELLED,
    ];

    /**
     * Batch 24: how many times the worker may auto-retry one job
     * after a transient failure. One retry only — a second
     * transient failure is a real failure, not bad luck.
     */
    public const MAX_AUTO_RETRIES = 1;

    /**
     * Worker stage names that name a pipeline state. When the worker
     * reports one of these stages, the stored state follows the stage
     * so the job page never shows a stale state (e.g. "probing" while
     * the stage is "rendering"). Stages not listed here
     * (acquiring_source, uploading_clips, claimed, ready, ...) carry
     * no state of their own and leave the state untouched.
     */
    public const STAGE_TO_STATE = [
        'probing' => self::STATE_PROBING,
        'extracting_audio' => self::STATE_EXTRACTING_AUDIO,
        'transcribing' => self::STATE_TRANSCRIBING,
        'detecting_scenes' => self::STATE_DETECTING_SCENES,
        'analyzing' => self::STATE_ANALYZING,
        'selecting_clips' => self::STATE_SELECTING_CLIPS,
        'rendering' => self::STATE_RENDERING,
        'captioning' => self::STATE_CAPTIONING,
        'validating' => self::STATE_VALIDATING,
    ];

    /**
     * Allowed state transitions. A transition not listed here is invalid
     * and must be rejected, never silently applied (spec §11/§12).
     *
     * Notes:
     * - 'failed' -> 'queued' is the retry path (retry re-queues the job).
     * - 'rendering' may go straight to 'validating' when captions are off.
     * - Any in-flight state may move to 'cancelling' (user/admin cancel);
     *   only 'cancelling' may move to 'cancelled'.
     */
    public const VALID_TRANSITIONS = [
        self::STATE_UPLOADED => [self::STATE_QUEUED, self::STATE_CANCELLING, self::STATE_CANCELLED, self::STATE_FAILED],
        self::STATE_QUEUED => [self::STATE_PROBING, self::STATE_CANCELLING, self::STATE_CANCELLED, self::STATE_FAILED],
        self::STATE_PROBING => [self::STATE_EXTRACTING_AUDIO, self::STATE_CANCELLING, self::STATE_FAILED],
        self::STATE_EXTRACTING_AUDIO => [self::STATE_TRANSCRIBING, self::STATE_CANCELLING, self::STATE_FAILED],
        self::STATE_TRANSCRIBING => [self::STATE_DETECTING_SCENES, self::STATE_CANCELLING, self::STATE_FAILED],
        self::STATE_DETECTING_SCENES => [self::STATE_ANALYZING, self::STATE_CANCELLING, self::STATE_FAILED],
        self::STATE_ANALYZING => [self::STATE_SELECTING_CLIPS, self::STATE_CANCELLING, self::STATE_FAILED],
        self::STATE_SELECTING_CLIPS => [self::STATE_RENDERING, self::STATE_CANCELLING, self::STATE_FAILED],
        self::STATE_RENDERING => [self::STATE_CAPTIONING, self::STATE_VALIDATING, self::STATE_CANCELLING, self::STATE_FAILED],
        self::STATE_CAPTIONING => [self::STATE_VALIDATING, self::STATE_CANCELLING, self::STATE_FAILED],
        self::STATE_VALIDATING => [self::STATE_COMPLETED, self::STATE_CANCELLING, self::STATE_FAILED],
        self::STATE_COMPLETED => [],
        self::STATE_FAILED => [self::STATE_QUEUED],
        self::STATE_CANCELLING => [self::STATE_CANCELLED, self::STATE_FAILED],
        self::STATE_CANCELLED => [],
    ];

    // Public-facing job status for the Muse-connected Job System (Phase 3).
    // The internal state machine keeps the fine-grained pipeline states
    // (spec §11); the public status is the simple Queued -> Processing ->
    // Ready / Failed view the user panel and the Muse worker use.
    public const PUBLIC_STATUS_QUEUED = 'queued';
    public const PUBLIC_STATUS_PROCESSING = 'processing';
    public const PUBLIC_STATUS_READY = 'ready';
    public const PUBLIC_STATUS_FAILED = 'failed';
    public const PUBLIC_STATUS_CANCELLED = 'cancelled';

    public const PUBLIC_STATUSES = [
        self::PUBLIC_STATUS_QUEUED,
        self::PUBLIC_STATUS_PROCESSING,
        self::PUBLIC_STATUS_READY,
        self::PUBLIC_STATUS_FAILED,
        self::PUBLIC_STATUS_CANCELLED,
    ];

    protected $fillable = [
        'project_id',
        'user_id',
        'media_asset_id',
        'state',
        'stage',
        'progress',
        'error_code',
        'error_message',
        'note',
        'intro_applied',
        'outro_applied',
        // Batch 4: title + hashtag suggestions from the job's own
        // transcript (null on silent jobs / jobs made before them).
        'title_suggestion',
        'hashtags',
        // Batch 21: auto chapters derived from the job's own
        // transcript (null on silent jobs / jobs made before them).
        'chapters',
        'engine_job_id',
        'settings',
        'source_type',
        'source_url',
        'source_path',
        // Batch 9: optional music bed (nullable path + original
        // name; both null when no bed was uploaded).
        'music_bed_path',
        'music_bed_name',
        // Batch 5: which disk the source file lives on ('local' or
        // 'cloud'). Defaults to 'local'.
        'disk',
        'started_at',
        'finished_at',
        // Batch 24: auto-retry bookkeeping — how many times the
        // worker auto-retried this job, the earliest time it may be
        // claimed again, and every failure it has ever had (kept
        // forever; a retry clears the CURRENT error, never history).
        'retry_count',
        'retry_after_at',
        'failure_history',
        // Notifications (2026-12-06): why the job was cancelled,
        // stored when the cancel is requested (user: 'You cancelled
        // this job.', admin: 'Cancelled by an admin.') so the push
        // + bell for a worker-finalised cancel still carry it.
        'cancellation_reason',
        // Batch 12: campaign compliance — the server-computed
        // checklist (on completion) and the user's manual brief
        // checks (ticked by hand on the job page).
        'campaign_checklist',
        'campaign_manual_checks',
        // Batch 19: the Whisper transcript the worker uploads
        // after transcription (null on silent jobs / jobs made
        // before this batch).
        'transcript_segments',
        // Full notification coverage (2026-12-06): the bulk batch
        // this job belongs to (one uuid per storeBulkLinks call).
        // Null on single jobs and on jobs made before this deploy.
        'bulk_group_id',
    ];

    protected function casts(): array
    {
        return [
            'progress' => 'integer',
            'settings' => 'array',
            'hashtags' => 'array',
            // Batch 21: auto chapters derived from the transcript.
            'chapters' => 'array',
            'intro_applied' => 'boolean',
            'outro_applied' => 'boolean',
            'campaign_checklist' => 'array',
            'campaign_manual_checks' => 'array',
            // Batch 19: the worker-uploaded transcript segments.
            'transcript_segments' => 'array',
            'started_at' => 'datetime',
            'finished_at' => 'datetime',
            // Batch 24: retry bookkeeping.
            'retry_after_at' => 'datetime',
            'failure_history' => 'array',
        ];
    }

    /**
     * Public status derived from the internal state:
     * uploaded/queued -> queued; completed -> ready; failed -> failed;
     * cancelled -> cancelled; every in-flight state -> processing.
     */
    public function publicStatus(): string
    {
        return match ($this->state) {
            self::STATE_UPLOADED, self::STATE_QUEUED => self::PUBLIC_STATUS_QUEUED,
            self::STATE_COMPLETED => self::PUBLIC_STATUS_READY,
            self::STATE_FAILED => self::PUBLIC_STATUS_FAILED,
            self::STATE_CANCELLED => self::PUBLIC_STATUS_CANCELLED,
            default => self::PUBLIC_STATUS_PROCESSING,
        };
    }

    /**
     * Walk the state machine from the current state to $to along the
     * shortest valid path (BFS over VALID_TRANSITIONS), applying each
     * intermediate transition. Throws InvalidArgumentException when no
     * valid path exists — the transition is rejected, never silently
     * applied. Used by the Muse Job API, which only speaks the public
     * statuses (Queued/Processing/Ready/Failed) while the stored state
     * machine keeps its fine-grained pipeline states.
     */
    public function advanceTo(string $to, ?string $stage = null, ?int $progress = null): static
    {
        if ($this->state === $to) {
            if ($stage !== null) {
                $this->stage = $stage;
            }
            if ($progress !== null) {
                $this->progress = max(0, min(100, $progress));
            }
            $this->save();

            return $this;
        }

        if (! in_array($to, self::STATES, true)) {
            throw new InvalidArgumentException("Unknown job state: {$to}");
        }

        $queue = [[$this->state]];
        $visited = [$this->state => true];
        $path = null;
        while ($queue !== []) {
            $candidate = array_shift($queue);
            $last = end($candidate);
            foreach (self::VALID_TRANSITIONS[$last] ?? [] as $next) {
                if (isset($visited[$next])) {
                    continue;
                }
                $visited[$next] = true;
                $nextPath = [...$candidate, $next];
                if ($next === $to) {
                    $path = $nextPath;
                    break 2;
                }
                $queue[] = $nextPath;
            }
        }

        if ($path === null) {
            throw new InvalidArgumentException(
                "Invalid job state transition: {$this->state} -> {$to}"
            );
        }

        foreach (array_slice($path, 1) as $step) {
            $isLast = $step === $to;
            $this->transitionTo($step, $isLast ? $stage : null, $isLast ? $progress : null);
        }

        return $this;
    }

    /**
     * User-facing representation: job + settings + clip list with duration,
     * size and download info. Internal filesystem paths are NOT included
     * (spec §13); clips expose a download URL instead.
     */
    public function toUserArray(): array
    {
        // Clips rendered before caption_style was recorded (2026-11-23)
        // carry null — the job's own style is what the worker burned in,
        // so it is the honest fallback for display and re-render checks.
        $jobStyle = $this->settings['caption_style'] ?? null;
        $clips = $this->clips()->with('latestPerformance')->orderBy('id')->get()->map(function ($clip) use ($jobStyle) {
            $performance = $clip->latestPerformance;
            return [
                'id' => $clip->id,
                'title' => $clip->title,
                'status' => $clip->status,
                'start_seconds' => $clip->start_seconds,
                'end_seconds' => $clip->end_seconds,
                'duration_seconds' => $clip->duration_seconds,
                'aspect_ratio' => $clip->aspect_ratio,
                'file_size_bytes' => $clip->file_size_bytes,
                'score' => $clip->score,
                'score_breakdown' => $clip->score_breakdown,
                'reason' => $clip->reason,
                'transcript_excerpt' => $clip->transcript_excerpt,
                'thumbnail_path' => $clip->thumbnail_path,
                // Batch 4: thumbnail-picker candidates (null on older
                // clips) and the favourite flag.
                'thumbnail_candidates' => $clip->thumbnail_candidates,
                'is_favourite' => (bool) $clip->is_favourite,
                // Batch 9: face tracking as reported by the worker
                // (false when it did not send it) and the Variant B
                // link (null = this clip is an original).
                'face_tracked' => (bool) $clip->face_tracked,
                'variant_of_clip_id' => $clip->variant_of_clip_id,
                'caption_style' => $clip->caption_style ?? $jobStyle,
                'download_url' => url("/api/v1/clips/{$clip->id}/download"),
                // Batch 12: per-clip campaign attachment — the clip's
                // own title + hashtags, its post caption (required
                // verbatim or auto-derived), where the caption came
                // from, the exact OST text actually burned, and which
                // required items this clip applied. Null on clips
                // rendered before this batch.
                'title_suggestion' => $clip->title_suggestion,
                'hashtags' => $clip->hashtags,
                'post_caption' => $clip->post_caption,
                'caption_source' => $clip->caption_source,
                'ost_burned_text' => $clip->ost_burned_text,
                'required_items_applied' => $clip->required_items_applied,
                // Batch 13: the grade this clip actually rendered
                // with + the auto picker's reason. Null on clips
                // rendered before this batch.
                'colour_grade_applied' => $clip->colour_grade_applied,
                'colour_grade_reason' => $clip->colour_grade_reason,
                // Batch 15 — Viral Intelligence: the worker-measured
                // opening-hook score + reason, the per-second
                // retention curve, and whether the clip was rendered
                // loop-perfect. Null/false on clips rendered before
                // this batch. 'performance' is the latest
                // USER-ENTERED posted result (null = never posted —
                // never invented).
                'hook_score' => $clip->hook_score,
                'hook_reason' => $clip->hook_reason,
                'retention_curve' => $clip->retention_curve,
                'loop_ready' => (bool) $clip->loop_ready,
                // AI hook rewrite: the Gemini-written hook, title
                // description and model, the original opening line
                // it replaced, and the fallback reason when the
                // rewrite did not run. Null on clips rendered
                // before this batch.
                'ai_hook' => $clip->ai_hook,
                'ai_description' => $clip->ai_description,
                'ai_model' => $clip->ai_model,
                'ai_original_opening' => $clip->ai_original_opening,
                'ai_fallback_reason' => $clip->ai_fallback_reason,
                // Batch 25 — hook variants: up to 3 distinct hook
                // texts the worker derived for this clip. Null on
                // clips rendered before this batch and on campaign
                // clips (the guard skips variants there).
                'hook_variants' => $clip->hook_variants,
                // Batch 19 — B-roll: whether stock footage was
                // actually overlaid, the clip-relative spans, and
                // the Pexels page URL of the stock video used.
                // Null/false on clips rendered before this batch.
                'b_roll_applied' => (bool) $clip->b_roll_applied,
                'b_roll_segments' => $clip->b_roll_segments,
                'b_roll_source_url' => $clip->b_roll_source_url,
                // Batch 21 — the direct file URL of the stock clip
                // used (the picked clip's URL for Stock Library
                // picks; null when the stock came from a search
                // and only the page was kept).
                'b_roll_file_url' => $clip->b_roll_file_url,
                // Batch 23 — eye contact / gaze: the worker-measured
                // gaze score (0–100) + faces sampled. Null when no
                // face was detected (faceless clips) or the clip
                // predates gaze scoring — never invented.
                'gaze_score' => $clip->gaze_score,
                'gaze_faces' => $clip->gaze_faces,
                'performance' => $performance ? [
                    'id' => $performance->id,
                    'platform' => $performance->platform,
                    'views' => $performance->views,
                    'likes' => $performance->likes,
                    'comments' => $performance->comments,
                    'shares' => $performance->shares,
                    'posted_at' => $performance->posted_at?->toDateString(),
                    'notes' => $performance->notes,
                    'created_at' => $performance->created_at,
                ] : null,
                'created_at' => $clip->created_at,
            ];
        })->all();

        return [
            'id' => $this->id,
            'project_id' => $this->project_id,
            'status' => $this->publicStatus(),
            'state' => $this->state,
            'stage' => $this->stage,
            'progress' => $this->progress,
            'settings' => $this->settings,
            'source_type' => $this->source_type,
            'source_url' => $this->source_url,
            // Batch 9: the music bed's original file name (null =
            // no bed uploaded). The internal storage path is never
            // exposed here; the worker downloads over the muse
            // music-bed endpoint instead.
            'music_bed_name' => $this->music_bed_name,
            'clips' => $clips,
            'error_code' => $this->error_code,
            'error_message' => $this->error_message,
            'note' => $this->note,
            // Batch 24: auto-retry bookkeeping — the count, the
            // earliest re-claim time, and every failure this job
            // has ever had (the original error survives a retry).
            'retry_count' => (int) ($this->retry_count ?? 0),
            'retry_after_at' => $this->retry_after_at,
            'failure_history' => $this->failure_history ?? [],
            'intro_applied' => (bool) $this->intro_applied,
            'outro_applied' => (bool) $this->outro_applied,
            // Batch 4: title + hashtag suggestions (null when the job
            // had no speech to derive them from).
            'title_suggestion' => $this->title_suggestion,
            'hashtags' => $this->hashtags,
            // Batch 21: auto chapters (null when the job had no
            // speech to derive them from).
            'chapters' => $this->chapters,
            // Batch 12: campaign compliance checklist (null when the
            // job has no required campaign items) and the manual
            // brief checks the user ticks by hand.
            'campaign_checklist' => $this->campaign_checklist,
            'campaign_manual_checks' => $this->campaign_manual_checks,
            'started_at' => $this->started_at,
            'finished_at' => $this->finished_at,
            'created_at' => $this->created_at,
            'updated_at' => $this->updated_at,
        ];
    }

    public function project()
    {
        return $this->belongsTo(Project::class);
    }

    public function user()
    {
        return $this->belongsTo(User::class);
    }

    public function mediaAsset()
    {
        return $this->belongsTo(MediaAsset::class);
    }

    public function clips()
    {
        return $this->hasMany(Clip::class, 'job_id');
    }

    public function isTerminal(): bool
    {
        return in_array($this->state, self::TERMINAL_STATES, true);
    }

    public function canTransitionTo(string $to): bool
    {
        return in_array($to, self::VALID_TRANSITIONS[$this->state] ?? [], true);
    }

    /**
     * Advance the stored state to the pipeline state a worker stage
     * names, when that state is reachable from here. Unknown stages,
     * backwards targets and terminal/failed/cancelling jobs leave the
     * state untouched — the stage string itself is still recorded by
     * the caller, so nothing is lost.
     */
    public function followStage(?string $stage): static
    {
        if ($stage === null) {
            return $this;
        }

        if ($this->isTerminal()
            || $this->state === self::STATE_FAILED
            || $this->state === self::STATE_CANCELLING) {
            return $this;
        }

        $target = self::STAGE_TO_STATE[$stage] ?? null;
        if ($target === null || $target === $this->state) {
            return $this;
        }

        // Only ever move forward along the pipeline: the state
        // machine's failed -> queued retry edge would otherwise let
        // advanceTo() walk backwards through a failure (rendering ->
        // failed -> queued -> probing). A stage naming an earlier
        // state is ignored, never a 422.
        $order = [
            self::STATE_UPLOADED,
            self::STATE_QUEUED,
            self::STATE_PROBING,
            self::STATE_EXTRACTING_AUDIO,
            self::STATE_TRANSCRIBING,
            self::STATE_DETECTING_SCENES,
            self::STATE_ANALYZING,
            self::STATE_SELECTING_CLIPS,
            self::STATE_RENDERING,
            self::STATE_CAPTIONING,
            self::STATE_VALIDATING,
            self::STATE_COMPLETED,
        ];
        $currentPos = array_search($this->state, $order, true);
        $targetPos = array_search($target, $order, true);
        if ($currentPos === false || $targetPos === false || $targetPos <= $currentPos) {
            return $this;
        }

        try {
            return $this->advanceTo($target);
        } catch (InvalidArgumentException) {
            // Backwards or otherwise illegal: keep the state.
            return $this;
        }
    }

    /**
     * Throw unless the transition from the current state to $to is allowed.
     */
    public function assertValidTransition(string $to): void
    {
        if (! in_array($to, self::STATES, true)) {
            throw new InvalidArgumentException("Unknown job state: {$to}");
        }

        if (! $this->canTransitionTo($to)) {
            throw new InvalidArgumentException(
                "Invalid job state transition: {$this->state} -> {$to}"
            );
        }
    }

    /**
     * Move to $to after validating the transition. Sets started_at on the
     * first move out of 'uploaded'/'queued' and finished_at on terminal
     * states. Returns $this for chaining.
     */
    public function transitionTo(string $to, ?string $stage = null, ?int $progress = null): static
    {
        $this->assertValidTransition($to);

        $this->state = $to;

        if ($stage !== null) {
            $this->stage = $stage;
        }

        if ($progress !== null) {
            $this->progress = max(0, min(100, $progress));
        }

        if ($this->started_at === null && ! in_array($to, [self::STATE_UPLOADED, self::STATE_QUEUED], true)) {
            $this->started_at = now();
        }

        if (in_array($to, self::TERMINAL_STATES, true) || $to === self::STATE_FAILED) {
            $this->finished_at = now();
        }

        // A retry clears the previous failure record (the CURRENT
        // error_code/error_message) — but NEVER the failure history:
        // Batch 24 keeps every failure in failure_history so a
        // retried job still shows what originally went wrong.
        if ($to === self::STATE_QUEUED) {
            $this->error_code = null;
            $this->error_message = null;
            $this->finished_at = null;
        }

        $this->save();

        return $this;
    }

    /**
     * Record a failure: moves to 'failed' (from any non-terminal state)
     * and keeps a safe error code/message. Never expose internals here.
     *
     * Batch 24: the failure is ALSO appended to failure_history
     * (capped at 10 entries) — a later retry clears the current
     * error fields but the history survives, so the original error
     * is never lost.
     */
    public function fail(?string $errorCode = null, ?string $errorMessage = null): static
    {
        if ($this->isTerminal()) {
            throw new InvalidArgumentException(
                "Cannot fail a job in terminal state: {$this->state}"
            );
        }

        $this->appendFailureHistory([
            'at' => now()->toIso8601String(),
            'code' => $errorCode,
            'message' => $errorMessage,
            'auto_retry' => false,
        ]);

        $this->error_code = $errorCode;
        $this->error_message = $errorMessage;

        return $this->transitionTo(self::STATE_FAILED);
    }

    /**
     * Batch 24: append one entry to failure_history (max 10, oldest
     * dropped first). Does not save — the caller saves with the
     * transition that follows.
     */
    public function appendFailureHistory(array $entry): static
    {
        $history = is_array($this->failure_history) ? $this->failure_history : [];
        $history[] = $entry;

        $this->failure_history = array_values(array_slice($history, -10));

        return $this;
    }

    /**
     * Batch 24: re-queue this job after a transient failure.
     *
     * The job must be in-flight (or already failed); terminal and
     * cancelling jobs are never auto-retried. The failure is
     * recorded in failure_history, the retry is counted, and the
     * job may not be claimed again until retry_after_at. The note
     * leads with the retry line so it survives truncation. A second
     * auto-retry is refused — the caller must mark the job Failed.
     */
    public function autoRetry(string $reason, int $delaySeconds): static
    {
        if ($this->isTerminal() || $this->state === self::STATE_CANCELLING) {
            throw new InvalidArgumentException(
                "Cannot auto-retry a job in state: {$this->state}"
            );
        }
        if ((int) ($this->retry_count ?? 0) >= self::MAX_AUTO_RETRIES) {
            throw new InvalidArgumentException('Auto-retry limit reached for this job.');
        }

        $attempt = (int) ($this->retry_count ?? 0) + 1;
        $this->appendFailureHistory([
            'at' => now()->toIso8601String(),
            'code' => 'transient_retry',
            'message' => $reason,
            'auto_retry' => true,
        ]);
        $this->error_code = 'transient_retry';
        $this->error_message = $reason;

        // In-flight -> failed -> queued is the only legal walk (the
        // state machine has no in-flight -> queued edge).
        // transitionTo(FAILED) sets finished_at; transitionTo(QUEUED)
        // clears it again, and clears the CURRENT error fields while
        // failure_history survives.
        if ($this->state !== self::STATE_FAILED) {
            $this->transitionTo(self::STATE_FAILED);
        }
        $this->retry_count = $attempt;
        $this->retry_after_at = now()->addSeconds($delaySeconds);
        $retryNote = "Auto-retry {$attempt}/".self::MAX_AUTO_RETRIES
            ." after transient error: {$reason} — retrying after {$delaySeconds}s.";
        $this->note = $this->note ? "{$retryNote} {$this->note}" : $retryNote;
        $this->transitionTo(self::STATE_QUEUED);

        return $this;
    }
}
