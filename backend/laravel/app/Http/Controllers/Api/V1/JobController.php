<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\Avatar;
use App\Models\LibraryMusic;
use App\Models\MediaAsset;
use App\Models\Notification;
use App\Models\Plan;
use App\Models\ProcessingJob;
use App\Models\Project;
use App\Models\User;
use App\Support\CampaignBriefParser;
use App\Support\CampaignChecklist;
use App\Support\BulkJobNotifier;
use App\Support\JobSettingsRules;
use App\Support\MediaStorage;
use App\Support\PlatformGate;
use App\Support\PlatformSettings;
use App\Support\PlanService;
use App\Support\PushDispatcher;
use App\Support\QueueEstimate;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use InvalidArgumentException;

class JobController extends Controller
{
    /**
     * GET /api/v1/jobs — list my jobs (newest first, filter by status).
     * status is the public status: queued | processing | ready | failed |
     * cancelled.
     */
    public function index(Request $request)
    {
        // Batch 23: my jobs (owned) PLUS jobs in any project of a
        // workspace I am a member of. Jobs in other users' personal
        // workspaces never appear.
        $user = $request->user();
        $workspaceIds = $user->memberWorkspaceIds();

        $jobs = ProcessingJob::query()
            ->where(function ($q) use ($user, $workspaceIds) {
                $q->where('user_id', $user->id);
                if ($workspaceIds !== []) {
                    $q->orWhereHas('project', function ($pq) use ($workspaceIds) {
                        $pq->whereIn('workspace_id', $workspaceIds);
                    });
                }
            })
            ->with('clips')
            ->when($request->filled('status'), function ($query) use ($request) {
                $status = strtolower($request->input('status'));
                $states = match ($status) {
                    'queued' => [ProcessingJob::STATE_UPLOADED, ProcessingJob::STATE_QUEUED],
                    'processing' => array_values(array_diff(
                        ProcessingJob::STATES,
                        [
                            ProcessingJob::STATE_UPLOADED, ProcessingJob::STATE_QUEUED,
                            ProcessingJob::STATE_COMPLETED, ProcessingJob::STATE_FAILED,
                            ProcessingJob::STATE_CANCELLED,
                        ]
                    )),
                    'ready' => [ProcessingJob::STATE_COMPLETED],
                    'failed' => [ProcessingJob::STATE_FAILED],
                    'cancelled' => [ProcessingJob::STATE_CANCELLED],
                    default => null,
                };
                if ($states !== null) {
                    $query->whereIn('state', $states);
                }
            })
            ->latest()
            ->paginate(20);

        // Batch 11: queue position + estimated wait, from one shared
        // snapshot so positions stay consistent across pages.
        $snapshot = QueueEstimate::snapshot();
        $jobs->getCollection()->transform(function ($job) use ($snapshot) {
            $arr = $job->toUserArray();
            $arr['queue'] = QueueEstimate::forJob($job, $snapshot);

            return $arr;
        });

        return response()->json($jobs);
    }

    /**
     * POST /api/v1/jobs — create a job (Phase 3, Muse-connected Job System).
     *
     * Source is EITHER an uploaded video file OR a pasted link (YouTube /
     * TikTok / Drive / direct MP4). Settings come ONLY from dropdowns /
     * toggles: platform, ratio, clip count, duration mode + seconds
     * (or min/max), captions + language, on-screen text, job type
     * (+ campaign requirements), layout, clip selection mode
     * (interesting_only / fill_any). No free-text settings except the
     * campaign requirements text and an optional title.
     *
     * A project is created automatically when project_id is omitted.
     * The job starts in state 'queued'; the Muse worker picks it up via
     * the Job API. Uploads are validated with FFprobe when the binary is
     * available — a file that does not probe as a playable video is
     * rejected with 422.
     */
    public function store(Request $request)
    {
        // Batch 10: suspended users and maintenance mode stop here,
        // before any validation or file handling.
        if (($gateError = PlatformGate::forJobCreation($request->user())) !== null) {
            return $gateError;
        }

        // Multipart (FormData) clients send booleans as the strings
        // "true"/"false"; Laravel's `boolean` rule only accepts
        // true/false/1/0/"1"/"0", so normalise the string forms first.
        // (JSON clients send real booleans and are unaffected.)
        // The field list is DERIVED from JobSettingsRules (every field
        // whose rule includes 'boolean') — never hard-coded here, so
        // a future boolean setting can never be missed again (the
        // 2026-11-30 422: Batch 23's flags were in the rules but not
        // in the old hard-coded list, and every file-upload job
        // failed validation).
        foreach (JobSettingsRules::booleanFields() as $boolField) {
            if ($request->has($boolField) && is_string($request->input($boolField))) {
                $request->merge([
                    $boolField => filter_var($request->input($boolField), FILTER_VALIDATE_BOOLEAN, FILTER_NULL_ON_FAILURE)
                        ?? $request->input($boolField),
                ]);
            }
        }

        // Batch 4: bulk creation — several files, one shared settings
        // form, one job per file. Branched before the single-file
        // validation below (which requires exactly one source).
        if ($request->hasFile('files')) {
            return $this->storeBulk($request);
        }

        $user = $request->user();

        // Settings rules live in JobSettingsRules so presets validate
        // against the exact same rules as job creation (no drift).
        // Batch 11: the clip-count cap is the user's EFFECTIVE cap —
        // admin per-user override > plan > platform default
        // (PlanService). The file-size cap stays platform-controlled.
        $validated = $request->validate(array_merge([
            'title' => ['sometimes', 'nullable', 'string', 'max:255'],
            'project_id' => ['sometimes', 'nullable', 'integer', 'exists:projects,id'],
            'file' => ['sometimes', 'file', 'mimes:mp4,mov,mkv,webm', 'max:' . (PlatformSettings::limit('max_upload_mb') * 1024)],
            'source_url' => ['sometimes', 'nullable', 'url', 'max:2048'],
            // Batch 9: optional music bed (mp3/wav/m4a, max 50 MB).
            // ffprobe-validated as audio in checkMusicBed below.
            'music_bed' => ['sometimes', 'file', 'mimes:mp3,wav,m4a', 'max:51200'],
            // Batch 21: a saved Stock Library track as the music
            // bed (library_music id, must belong to the user — the
            // ownership check is in storeLibraryMusic). An uploaded
            // music_bed file wins when both are sent. Bulk jobs do
            // not take library_music_id (their shared form has no
            // track picker).
            'library_music_id' => ['sometimes', 'nullable', 'integer', 'exists:library_music,id'],
        ], JobSettingsRules::rules(PlanService::effectiveMaxClips($user))));

        $hasFile = $request->hasFile('file');
        $hasUrl = ! empty($validated['source_url']);

        if ($hasFile === $hasUrl) {
            return response()->json([
                'error' => 'validation_error',
                'message' => 'Provide exactly one source: either an uploaded video file or a source_url link.',
            ], 422);
        }

        if (($sharedError = $this->checkSharedRules($validated)) !== null) {
            return $sharedError;
        }

        // Batch 23: an avatar_id must be an Avatar the user owns.
        if (($avatarError = $this->checkAvatarOwnership($user, $validated)) !== null) {
            return $avatarError;
        }

        if (($bedError = $this->checkMusicBed($request)) !== null) {
            return $bedError;
        }

        // Batch 10: disabled features and the free daily limit are
        // enforced here — before any file is stored or job created.
        if (($featureError = PlatformGate::forJobSettings($validated, $request->hasFile('music_bed'))) !== null) {
            return $featureError;
        }
        if (($limitError = PlatformGate::dailyLimit($user)) !== null) {
            return $limitError;
        }
        // Batch 11: the plan's lifetime clip total and the export
        // tier are enforced the same way, before any file is stored.
        $expectedRows = QueueEstimate::expectedClipRows([
            'clip_count' => $validated['clip_count'],
            'export_ratios' => $validated['export_ratios'] ?? null,
            'aspect_ratio' => $validated['aspect_ratio'],
        ]);
        if (($clipsError = PlatformGate::totalClips($user, $expectedRows)) !== null) {
            return $clipsError;
        }
        if (($tierError = PlatformGate::exportTier($user, $validated['export_resolution'] ?? $validated['export_quality'] ?? null)) !== null) {
            return $tierError;
        }

        $project = null;
        if (! empty($validated['project_id'])) {
            $project = Project::findOrFail($validated['project_id']);
            // Batch 23: the project must be one the user may edit —
            // their own, or in a workspace where they are owner /
            // editor. A viewer (or a non-member) gets 403, never a
            // job in someone else's workspace.
            if (! $project->userCanEdit($user)) {
                return response()->json(['error' => 'forbidden', 'message' => 'You cannot create jobs in this project.'], 403);
            }
        }

        $mediaAsset = null;
        $sourceType = 'link';
        $sourcePath = null;
        $sourceUrl = $validated['source_url'] ?? null;

        if ($hasUrl) {
            if (! $this->isAllowedSourceUrl($sourceUrl)) {
                return response()->json([
                    'error' => 'validation_error',
                    'message' => 'source_url must be a YouTube, TikTok, Google Drive, or direct video-file (mp4/mov/mkv/webm) link.',
                ], 422);
            }
            $sourceType = 'link';
        } else {
            $sourceType = 'upload';
            $file = $request->file('file');
            $extension = strtolower($file->getClientOriginalExtension());
            $storedFilename = Str::uuid()->toString().'.'.$extension;
            $relativePath = 'uploads/'.$storedFilename;
            // Batch 5: the source goes to the user's disk — local as
            // before, or their cloud bucket when configured + enabled.
            $diskName = MediaStorage::diskNameFor($user);
            $disk = MediaStorage::disk($diskName, $user);
            $disk->putFileAs('uploads', $file, $storedFilename);
            [$absolutePath, $isTemp] = MediaStorage::localPathFor($diskName, $relativePath, $user);

            // Validate the upload is a real playable video (spec §13).
            $probe = $this->probeVideo($absolutePath);
            if ($isTemp) {
                @unlink($absolutePath);
            }
            if ($probe === null) {
                $disk->delete($relativePath);

                return response()->json([
                    'error' => 'validation_error',
                    'message' => 'The uploaded file is not a playable video (FFprobe could not read it).',
                ], 422);
            }

            if ($project === null) {
                $project = $user->projects()->create([
                    'title' => $validated['title'] ?? pathinfo($file->getClientOriginalName(), PATHINFO_FILENAME),
                    'description' => null,
                    'content_type' => $validated['content_type'] ?? 'general',
                    'status' => Project::STATUS_PROCESSING,
                ]);
            }

            $mediaAsset = MediaAsset::create([
                'project_id' => $project->id,
                'user_id' => $user->id,
                'original_filename' => $file->getClientOriginalName(),
                'stored_filename' => $storedFilename,
                'mime' => $file->getMimeType(),
                'extension' => $extension,
                'size_bytes' => $file->getSize(),
                'duration_seconds' => $probe['duration'],
                'width' => $probe['width'],
                'height' => $probe['height'],
                'fps' => $probe['fps'],
                'video_codec' => $probe['video_codec'],
                'audio_codec' => $probe['audio_codec'],
                'storage_path' => $relativePath,
                'status' => MediaAsset::STATUS_READY,
            ]);
            $sourcePath = $relativePath;
        }

        if ($project === null) {
            $project = $user->projects()->create([
                'title' => $validated['title'] ?? ('Clip job — '.parse_url($sourceUrl, PHP_URL_HOST)),
                'description' => null,
                'content_type' => $validated['content_type'] ?? 'general',
                'status' => Project::STATUS_PROCESSING,
            ]);
        }

        $settings = $this->buildSettings($validated, $sourceType, $sourceUrl, $sourcePath, $user);

        $job = ProcessingJob::create([
            'project_id' => $project->id,
            'user_id' => $user->id,
            'media_asset_id' => $mediaAsset?->id,
            'state' => ProcessingJob::STATE_QUEUED,
            'stage' => 'Queued',
            'progress' => 0,
            'settings' => $settings,
            'source_type' => $sourceType,
            'source_url' => $sourceUrl,
            'source_path' => $sourcePath,
            // Batch 5: the disk the source lives on (local, or the
            // user's cloud bucket). Link jobs have no file; 'local'
            // is the harmless default there.
            'disk' => $diskName ?? MediaStorage::DISK_LOCAL,
            // Batch 12: the manual brief checks start unchecked from
            // job creation, so they are tickable while the job runs —
            // not only after it completes. Batch 14: parsed briefs
            // contribute only the lines the parser could not follow.
            'campaign_manual_checks' => CampaignChecklist::manualChecksForJob($settings),
        ]);

        // Batch 9: the music bed is stored after the job exists so
        // its path can carry the job id.
        $this->storeMusicBed($request, $job);
        // Batch 21: a saved Stock Library track as the music bed
        // (an uploaded music_bed file wins when both are sent).
        $this->storeLibraryMusic($request, $job);

        return response()->json(['job' => $job->fresh()->toUserArray()], 201);
    }

    /**
     * Batch 4: bulk job creation — up to 5 source files with ONE
     * shared settings form, one job per file, identical settings.
     * Every file is probed with ffprobe BEFORE any job is created,
     * so one bad file rejects the whole request with no jobs made.
     * A project_id puts all jobs in that project; otherwise each
     * file gets its own project (title = the file name). Returns
     * ['jobs' => [...]]; the single-file response is unchanged.
     */
    private function storeBulk(Request $request)
    {
        // Batch 10: suspended users, maintenance mode and the bulk
        // feature toggle stop here, before any validation or probing.
        if (($gateError = PlatformGate::forJobCreation($request->user())) !== null) {
            return $gateError;
        }
        if (! PlatformSettings::feature('bulk_jobs')) {
            return PlatformGate::featureDenied('bulk_jobs', 'Bulk jobs are disabled by the admin.');
        }

        $user = $request->user();

        $validated = $request->validate(array_merge([
            'title' => ['sometimes', 'nullable', 'string', 'max:255'],
            'project_id' => ['sometimes', 'nullable', 'integer', 'exists:projects,id'],
            'files' => ['required', 'array', 'min:1', 'max:' . PlatformSettings::limit('max_bulk_files')],
            'files.*' => ['file', 'mimes:mp4,mov,mkv,webm', 'max:' . (PlatformSettings::limit('max_upload_mb') * 1024)],
            // Batch 9: one shared music bed for all bulk jobs.
            'music_bed' => ['sometimes', 'file', 'mimes:mp3,wav,m4a', 'max:51200'],
        ], JobSettingsRules::rules(PlanService::effectiveMaxClips($user))));

        if (! empty($request->input('source_url'))) {
            return response()->json([
                'error' => 'validation_error',
                'message' => 'Bulk jobs take files only — a source_url cannot be shared across multiple jobs.',
            ], 422);
        }

        // Batch 18: manual windows and series are per-source
        // choices — the same windows / parts cannot apply to
        // several different files. Create one job per file instead.
        if (! empty($validated['manual_windows']) || ! empty($validated['series_parts'])) {
            return response()->json([
                'error' => 'validation_error',
                'message' => 'Manual windows and series are not supported for bulk jobs — create one job per file instead.',
            ], 422);
        }

        if (($sharedError = $this->checkSharedRules($validated)) !== null) {
            return $sharedError;
        }

        // Batch 23: an avatar_id must be an Avatar the user owns.
        if (($avatarError = $this->checkAvatarOwnership($user, $validated)) !== null) {
            return $avatarError;
        }

        if (($bedError = $this->checkMusicBed($request)) !== null) {
            return $bedError;
        }

        // Batch 10: disabled features and the daily limit (counted
        // across ALL files in this bulk request) are enforced before
        // any file is probed or job created.
        if (($featureError = PlatformGate::forJobSettings($validated, $request->hasFile('music_bed'))) !== null) {
            return $featureError;
        }
        /** @var \Illuminate\Http\UploadedFile[] $files */
        $files = $request->file('files');
        if (($limitError = PlatformGate::dailyLimit($user, count($files))) !== null) {
            return $limitError;
        }
        // Batch 11: the plan total counts every file in the bulk
        // request; the export tier is shared across all of them.
        $expectedRows = QueueEstimate::expectedClipRows([
            'clip_count' => $validated['clip_count'],
            'export_ratios' => $validated['export_ratios'] ?? null,
            'aspect_ratio' => $validated['aspect_ratio'],
        ]) * count($files);
        if (($clipsError = PlatformGate::totalClips($user, $expectedRows)) !== null) {
            return $clipsError;
        }
        if (($tierError = PlatformGate::exportTier($user, $validated['export_resolution'] ?? $validated['export_quality'] ?? null)) !== null) {
            return $tierError;
        }

        $project = null;
        if (! empty($validated['project_id'])) {
            $project = Project::findOrFail($validated['project_id']);
            // Batch 23: same edit check as single-job creation (see
            // store()).
            if (! $project->userCanEdit($user)) {
                return response()->json(['error' => 'forbidden', 'message' => 'You cannot create jobs in this project.'], 403);
            }
        }

        // Probe EVERY file first — a single unplayable file rejects
        // the request before any job (or file) is created.
        $probes = [];
        foreach ($files as $file) {
            $probe = $this->probeVideo($file->getPathname());
            if ($probe === null) {
                return response()->json([
                    'error' => 'validation_error',
                    'message' => "The uploaded file '{$file->getClientOriginalName()}' is not a playable video (FFprobe could not read it).",
                ], 422);
            }
            $probes[] = $probe;
        }

        $jobs = [];
        // Batch 5: bulk sources go to the user's disk, like single jobs.
        $diskName = MediaStorage::diskNameFor($user);
        $disk = MediaStorage::disk($diskName, $user);
        foreach ($files as $index => $file) {
            $probe = $probes[$index];
            $extension = strtolower($file->getClientOriginalExtension());
            $storedFilename = Str::uuid()->toString().'.'.$extension;
            $relativePath = 'uploads/'.$storedFilename;
            $disk->putFileAs('uploads', $file, $storedFilename);

            $jobProject = $project ?? $user->projects()->create([
                'title' => $validated['title'] ?? pathinfo($file->getClientOriginalName(), PATHINFO_FILENAME),
                'description' => null,
                'content_type' => $validated['content_type'] ?? 'general',
                'status' => Project::STATUS_PROCESSING,
            ]);

            $mediaAsset = MediaAsset::create([
                'project_id' => $jobProject->id,
                'user_id' => $user->id,
                'original_filename' => $file->getClientOriginalName(),
                'stored_filename' => $storedFilename,
                'mime' => $file->getMimeType(),
                'extension' => $extension,
                'size_bytes' => $file->getSize(),
                'duration_seconds' => $probe['duration'],
                'width' => $probe['width'],
                'height' => $probe['height'],
                'fps' => $probe['fps'],
                'video_codec' => $probe['video_codec'],
                'audio_codec' => $probe['audio_codec'],
                'storage_path' => $relativePath,
                'status' => MediaAsset::STATUS_READY,
            ]);

            $settings = $this->buildSettings($validated, 'upload', null, $relativePath, $user);

            $job = ProcessingJob::create([
                'project_id' => $jobProject->id,
                'user_id' => $user->id,
                'media_asset_id' => $mediaAsset->id,
                'state' => ProcessingJob::STATE_QUEUED,
                'stage' => 'Queued',
                'progress' => 0,
                'settings' => $settings,
                'source_type' => 'upload',
                'source_url' => null,
                'source_path' => $relativePath,
                'disk' => $diskName,
                // Batch 12: manual brief checks start unchecked from
                // job creation (see store()).
                'campaign_manual_checks' => CampaignChecklist::manualChecksForJob($settings),
            ]);
            $jobs[] = $job->fresh()->toUserArray();
            // Batch 9: the shared music bed is copied under each
            // bulk job's own id.
            $this->storeMusicBed($request, $job);
        }

        // storeMusicBed updates the rows after toUserArray was taken;
        // re-read so the response carries the bed name honestly.
        $jobs = ProcessingJob::whereIn('id', array_map(fn ($j) => $j['id'], $jobs))
            ->orderBy('id')
            ->get()->map(fn ($j) => $j->toUserArray())->all();

        return response()->json(['jobs' => $jobs], 201);
    }

    /**
     * Batch 26: bulk LINK job creation — up to 5 source URLs with
     * ONE shared settings form, one job per link, identical
     * settings. Every URL is validated with isAllowedSourceUrl
     * BEFORE any job is created, so one bad link rejects the whole
     * request with no jobs made. A project_id puts all jobs in
     * that project; otherwise each link gets its own project
     * (title = the link's host). Returns ['jobs' => [...]]; the
     * single-link response is unchanged. Bulk link jobs take no
     * music bed (the form has no bed picker for links).
     */
    public function storeBulkLinks(Request $request)
    {
        // Batch 10: suspended users, maintenance mode and the bulk
        // feature toggle stop here, before any validation.
        if (($gateError = PlatformGate::forJobCreation($request->user())) !== null) {
            return $gateError;
        }
        if (! PlatformSettings::feature('bulk_jobs')) {
            return PlatformGate::featureDenied('bulk_jobs', 'Bulk jobs are disabled by the admin.');
        }

        $user = $request->user();

        $validated = $request->validate(array_merge([
            'title' => ['sometimes', 'nullable', 'string', 'max:255'],
            'project_id' => ['sometimes', 'nullable', 'integer', 'exists:projects,id'],
            'source_urls' => ['required', 'array', 'min:1', 'max:' . PlatformSettings::limit('max_bulk_files')],
            'source_urls.*' => ['url', 'max:2048'],
        ], JobSettingsRules::rules(PlanService::effectiveMaxClips($user))));

        if (! empty($request->input('source_url'))) {
            return response()->json([
                'error' => 'validation_error',
                'message' => 'Bulk link jobs take source_urls (an array) — a single source_url cannot be shared across multiple jobs.',
            ], 422);
        }

        // Batch 18: manual windows and series are per-source
        // choices — the same windows / parts cannot apply to
        // several different links. Create one job per link instead.
        if (! empty($validated['manual_windows']) || ! empty($validated['series_parts'])) {
            return response()->json([
                'error' => 'validation_error',
                'message' => 'Manual windows and series are not supported for bulk jobs — create one job per link instead.',
            ], 422);
        }

        if (($sharedError = $this->checkSharedRules($validated)) !== null) {
            return $sharedError;
        }

        // Batch 23: an avatar_id must be an Avatar the user owns.
        if (($avatarError = $this->checkAvatarOwnership($user, $validated)) !== null) {
            return $avatarError;
        }

        // Batch 10: disabled features and the daily limit (counted
        // across ALL links in this bulk request) are enforced before
        // any job is created.
        if (($featureError = PlatformGate::forJobSettings($validated, false)) !== null) {
            return $featureError;
        }
        $urls = array_values($validated['source_urls']);
        if (($limitError = PlatformGate::dailyLimit($user, count($urls))) !== null) {
            return $limitError;
        }
        // Batch 11: the plan total counts every link in the bulk
        // request; the export tier is shared across all of them.
        $expectedRows = QueueEstimate::expectedClipRows([
            'clip_count' => $validated['clip_count'],
            'export_ratios' => $validated['export_ratios'] ?? null,
            'aspect_ratio' => $validated['aspect_ratio'],
        ]) * count($urls);
        if (($clipsError = PlatformGate::totalClips($user, $expectedRows)) !== null) {
            return $clipsError;
        }
        if (($tierError = PlatformGate::exportTier($user, $validated['export_resolution'] ?? $validated['export_quality'] ?? null)) !== null) {
            return $tierError;
        }

        // No duplicate links in one request — the same source twice
        // would make two identical jobs.
        $seen = [];
        foreach ($urls as $url) {
            if (isset($seen[$url])) {
                return response()->json([
                    'error' => 'validation_error',
                    'message' => "The link '{$url}' appears more than once — each link can only be used once per bulk request.",
                ], 422);
            }
            $seen[$url] = true;
        }

        // Validate EVERY link first — one bad link rejects the
        // request before any job is created.
        $bad = [];
        foreach ($urls as $url) {
            if (! self::isAllowedSourceUrl($url)) {
                $bad[] = $url;
            }
        }
        if ($bad !== []) {
            return response()->json([
                'error' => 'validation_error',
                'message' => 'These links are not supported (use a YouTube, TikTok, Google Drive, or direct video-file link): '.implode(', ', $bad),
            ], 422);
        }

        $project = null;
        if (! empty($validated['project_id'])) {
            $project = Project::findOrFail($validated['project_id']);
            // Batch 23: same edit check as single-job creation (see
            // store()).
            if (! $project->userCanEdit($user)) {
                return response()->json(['error' => 'forbidden', 'message' => 'You cannot create jobs in this project.'], 403);
            }
        }

        $jobs = [];
        // Full notification coverage (2026-12-06): one uuid for
        // the whole batch — the notifier replaces the per-job
        // pushes + bell rows with ONE summary when the batch
        // finishes. A 1-link "bulk" still gets the id, but the
        // notifier treats a 1-job group as a normal single job.
        $bulkGroupId = (string) Str::uuid();
        foreach ($urls as $url) {
            $jobProject = $project ?? $user->projects()->create([
                'title' => $validated['title'] ?? ('Clip job — '.parse_url($url, PHP_URL_HOST)),
                'description' => null,
                'content_type' => $validated['content_type'] ?? 'general',
                'status' => Project::STATUS_PROCESSING,
            ]);

            $settings = self::buildSettings($validated, 'link', $url, null, $user);

            $job = ProcessingJob::create([
                'project_id' => $jobProject->id,
                'user_id' => $user->id,
                'media_asset_id' => null,
                'bulk_group_id' => $bulkGroupId,
                'state' => ProcessingJob::STATE_QUEUED,
                'stage' => 'Queued',
                'progress' => 0,
                'settings' => $settings,
                'source_type' => 'link',
                'source_url' => $url,
                'source_path' => null,
                'disk' => MediaStorage::DISK_LOCAL,
                // Batch 12: manual brief checks start unchecked from
                // job creation (see store()).
                'campaign_manual_checks' => CampaignChecklist::manualChecksForJob($settings),
            ]);
            $jobs[] = $job->fresh()->toUserArray();
        }

        return response()->json(['jobs' => $jobs], 201);
    }

    /**
     * Cross-field checks shared by single + bulk creation: a
     * campaign job needs its requirements text, and a min/max
     * duration pair must be ordered. Returns a 422 response or null.
     */
    private function checkSharedRules(array $validated): ?\Illuminate\Http\JsonResponse
    {
        // Batch 12: a campaign job needs its brief — sent as
        // campaign_brief by the wizard, or as campaign_requirements
        // by older clients. Either one satisfies the rule.
        if (($validated['job_type'] ?? 'myself') === 'campaign'
            && empty($validated['campaign_brief'])
            && empty($validated['campaign_requirements'])) {
            return response()->json([
                'error' => 'validation_error',
                'message' => 'campaign_brief is required when job_type is campaign.',
            ], 422);
        }

        // Batch 22: a cloned voice with no replacement line is a
        // 422 — the worker would have nothing to say in that voice.
        if (! empty($validated['voice_clone_id'])
            && trim((string) ($validated['overdub_text'] ?? '')) === '') {
            return response()->json([
                'error' => 'validation_error',
                'message' => 'overdub_text is required when voice_clone_id is set.',
            ], 422);
        }

        if (isset($validated['duration_min_seconds'], $validated['duration_max_seconds'])
            && $validated['duration_min_seconds'] >= $validated['duration_max_seconds']) {
            return response()->json([
                'error' => 'validation_error',
                'message' => 'duration_min_seconds must be less than duration_max_seconds.',
            ], 422);
        }

        // Min/Max mode needs BOTH bounds — a range with one end
        // missing is not a range. (minimum/maximum keep their
        // one-sided behaviour for old clients and clones.)
        if (($validated['duration_mode'] ?? null) === 'min_max'
            && (! isset($validated['duration_min_seconds'], $validated['duration_max_seconds']))) {
            return response()->json([
                'error' => 'validation_error',
                'message' => 'duration_min_seconds and duration_max_seconds are required when duration_mode is min_max.',
            ], 422);
        }

        // Batch 18: manual windows + series are mutually exclusive,
        // and manual windows must be ordered, non-overlapping, and
        // no more than clip_count. The worker renders exactly the
        // picked windows, so a bad list must fail here, not
        // mid-render. (Whether a window fits inside the source is
        // checked by the worker once it has probed the source —
        // the server cannot know the duration for a link source.)
        $windows = $validated['manual_windows'] ?? null;
        $parts = $validated['series_parts'] ?? null;
        if (! empty($windows) && ! empty($parts)) {
            return response()->json([
                'error' => 'validation_error',
                'message' => 'Pick either manual windows or a series, not both.',
            ], 422);
        }
        // Batch 19: a prompt moment search is a third "which
        // moments" mode — it excludes manual windows and series
        // the same way they exclude each other. The worker picks
        // moments by the prompt words; a picked window or a series
        // part leaves no room for a prompt.
        $prompt = trim((string) ($validated['moment_prompt'] ?? ''));
        if ($prompt !== '' && (! empty($windows) || ! empty($parts))) {
            return response()->json([
                'error' => 'validation_error',
                'message' => 'Pick either a moment prompt, manual windows, or a series — not more than one.',
            ], 422);
        }
        if (! empty($windows)) {
            if (count($windows) > (int) ($validated['clip_count'] ?? 0)) {
                return response()->json([
                    'error' => 'validation_error',
                    'message' => 'Manual windows ('.count($windows).') exceed the clip count ('.$validated['clip_count'].').',
                ], 422);
            }
            $sorted = array_map(fn ($w) => [
                'start' => (float) $w['start'],
                'end' => (float) $w['end'],
            ], $windows);
            usort($sorted, fn ($a, $b) => $a['start'] <=> $b['start']);
            $prevEnd = null;
            foreach ($sorted as $w) {
                if ($w['start'] >= $w['end']) {
                    return response()->json([
                        'error' => 'validation_error',
                        'message' => 'Each manual window needs a start before its end.',
                    ], 422);
                }
                if ($w['end'] - $w['start'] < 1 || $w['end'] - $w['start'] > 180) {
                    return response()->json([
                        'error' => 'validation_error',
                        'message' => 'Each manual window must be between 1 and 180 seconds long.',
                    ], 422);
                }
                if ($prevEnd !== null && $w['start'] < $prevEnd) {
                    return response()->json([
                        'error' => 'validation_error',
                        'message' => 'Manual windows must not overlap.',
                    ], 422);
                }
                $prevEnd = $w['end'];
            }
        }

        return null;
    }

    /**
     * Build the stored settings array from validated input. Shared
     * by single + bulk creation so the two can never drift apart.
     * Defaults mirror the pre-feature behaviour for every key an
     * old client omits.
     */
    // Batch 25: public static so ChannelWatchService can build
    // an auto-job's settings through this exact method — a watch
    // job must validate and default exactly like a manual job, and
    // the two must never drift apart. Pure function of its inputs
    // (no $this use); the static callers pass the same $validated
    // shape JobController::store validates.
    public static function buildSettings(array $validated, string $sourceType, ?string $sourceUrl, ?string $sourcePath, User $user): array
    {
        // Batch 12: a required on-screen text implies on-screen text
        // is ON — asking for text on screen while the toggle is off
        // is a contradiction, and the requirement wins (logged in
        // the worker too). The wizard also checks the toggle when the
        // user types a required OST.
        $brief = $validated['campaign_brief']
            ?? $validated['campaign_requirements']
            ?? null;
        // Batch 14: the brief is parsed deterministically (no LLM —
        // see CampaignBriefParser). The wizard sends only the brief
        // now, so the Batch 12 structured fields are DERIVED from
        // the parse when the client did not send them: first OST
        // choice, verbatim caption, hashtags. A client-sent value
        // still wins (Batch 12 API contract — old clients and old
        // presets keep working exactly as before).
        $parsed = CampaignBriefParser::parse($brief);
        $hasSent = fn (string $key): bool => isset($validated[$key])
            && trim((string) $validated[$key]) !== '';
        $campaignOst = $hasSent('campaign_ost')
            ? $validated['campaign_ost']
            : (($parsed['ost']['required'] && ! empty($parsed['ost']['choices']))
                ? $parsed['ost']['choices'][0]
                : null);
        $campaignOstRequired = $hasSent('campaign_ost')
            ? ($validated['campaign_ost_required'] ?? true)
            : (bool) $parsed['ost']['required'];
        $campaignCaption = $hasSent('campaign_caption')
            ? $validated['campaign_caption']
            : $parsed['caption']['verbatim'];
        $campaignCaptionRequired = $hasSent('campaign_caption')
            ? ($validated['campaign_caption_required'] ?? true)
            : (bool) $parsed['caption']['required'];
        $campaignHashtags = $hasSent('campaign_hashtags')
            ? $validated['campaign_hashtags']
            : (! empty($parsed['hashtags']) ? implode(' ', $parsed['hashtags']) : null);
        $campaignHashtagsRequired = $hasSent('campaign_hashtags')
            ? ($validated['campaign_hashtags_required'] ?? true)
            : (bool) ($parsed['hashtags_required'] ?? false);
        $requiredOst = ! empty($campaignOst) && $campaignOstRequired;

        return [
            'platform' => $validated['platform'],
            'aspect_ratio' => $validated['aspect_ratio'],
            // Cast: multipart (FormData) sends numbers as strings; the
            // stored settings must hold real numbers for the UI + worker.
            // Batch 18: a series job renders one clip per part, so its
            // clip count IS the part count, whatever the client sent.
            'clip_count' => ! empty($validated['series_parts'])
                ? (int) $validated['series_parts']
                : (int) $validated['clip_count'],
            'duration_mode' => $validated['duration_mode'],
            'duration_seconds' => (int) $validated['duration_seconds'],
            'duration_min_seconds' => isset($validated['duration_min_seconds']) ? (int) $validated['duration_min_seconds'] : null,
            'duration_max_seconds' => isset($validated['duration_max_seconds']) ? (int) $validated['duration_max_seconds'] : null,
            // Captions default OFF for new jobs (user rule 2026-11-30):
            // an explicit true still wins, and saved presets / old
            // jobs keep their stored value — only an omitted field
            // changes. The worker default matches (missing = OFF).
            'captions_enabled' => $validated['captions_enabled'] ?? false,
            'captions_language' => $validated['captions_language'] ?? 'auto',
            'caption_style' => $validated['caption_style'] ?? 'punchy',
            'selection_mode' => $validated['selection_mode'] ?? 'interesting_only',
            'on_screen_text' => $requiredOst ? true : ($validated['on_screen_text'] ?? false),
            // Batch 1 enhancements: ON unless the job explicitly turns
            // one off (the frontend sends all four; old API clients
            // that omit them get the new behaviour, as does the worker).
            'auto_zoom' => $validated['auto_zoom'] ?? true,
            'face_tracking' => $validated['face_tracking'] ?? true,
            'silence_removal' => $validated['silence_removal'] ?? true,
            'filler_removal' => $validated['filler_removal'] ?? true,
            // Batch 2: headline look + caption position — defaults are
            // the pre-Batch-2 behaviour (bold_bar headline, bottom
            // captions), so old API clients are unaffected.
            'headline_style' => $validated['headline_style'] ?? 'bold_bar',
            'caption_position' => $validated['caption_position'] ?? 'bottom',
            // Batch 9: OST position — WHERE the headline sits,
            // independent of headline_style (the look). Default map
            // when absent: bold_bar -> top, lower_third -> bottom,
            // big_centre -> centre. An explicit ost_position always
            // wins over the style default.
            'ost_position' => $validated['ost_position']
                ?? self::defaultOstPosition($validated['headline_style'] ?? 'bold_bar'),
            // Batch 9: OST language — 'source' unless asked for
            // (the headline stays in the video's own language); the
            // worker translates the derived headline when set.
            'ost_language' => $validated['ost_language'] ?? 'source',
            // Batch 9: SFX sting over cuts — 'none' unless asked for.
            'sfx' => $validated['sfx'] ?? 'none',
            // Batch 9: colour grade — 'none' unless asked for; 'none'
            // leaves the render pipeline untouched (the worker adds
            // no filter for it). Batch 13: the default is now 'auto'
            // — the worker analyses each clip and picks the look
            // that suits it.
            'colour_grade' => $validated['colour_grade'] ?? 'auto',
            // Batch 3: beat sync ON unless explicitly off (the worker
            // treats a missing key as ON too); caption translation off
            // ("none") unless asked for; Batch 13: the export ratio
            // is the job's own ratio only — 9:16 is no longer
            // force-included.
            'beat_sync' => $validated['beat_sync'] ?? true,
            'caption_translation' => $validated['caption_translation'] ?? 'none',
            'export_ratios' => self::normaliseExportRatios(
                $validated['export_ratios'] ?? null,
                $validated['aspect_ratio'],
            ),
            // Batch 6: caption safe zone ON unless explicitly off
            // (the worker treats a missing key as ON too); OFF keeps
            // the pre-Batch-6 full-width centred captions.
            'caption_safe_zone' => $validated['caption_safe_zone'] ?? true,
            // Batch 7: whole-clip on-screen text — all default OFF /
            // "none" / null, so old clients and old jobs render
            // exactly as before (the worker treats missing keys as
            // these defaults too).
            'ost_persistent' => $validated['ost_persistent'] ?? false,
            'ost_animation' => $validated['ost_animation'] ?? 'none',
            'end_card' => $validated['end_card'] ?? false,
            'end_card_text' => $validated['end_card_text'] ?? null,
            'keyword_popups' => $validated['keyword_popups'] ?? false,
            'lower_third_text' => $validated['lower_third_text'] ?? null,
            'progress_bar' => $validated['progress_bar'] ?? false,
            // Batch 4: logo overlay OFF unless explicitly on — a
            // watermark must never surprise the user (the worker also
            // treats a missing key as OFF).
            'logo_overlay' => $validated['logo_overlay'] ?? false,
            'job_type' => $validated['job_type'] ?? 'myself',
            // Batch 12: the full brief lives under both keys — the
            // new campaign_brief and the old campaign_requirements
            // (older worker versions and old clients read the old
            // one). The structured fields follow, each with its own
            // Required/Optional flag (default Required when typed —
            // the wizard sends the flag explicitly; an API client
            // that omits it gets Required for a non-empty field).
            // Batch 14: when the client sends no structured fields
            // (the wizard sends only the brief now), they are
            // derived from the parsed brief above — first OST choice,
            // verbatim caption, hashtags — and the full parse is
            // stored as campaign_parsed for the worker + job page.
            // A client-sent structured field still wins.
            'campaign_brief' => $brief,
            'campaign_requirements' => $brief,
            'campaign_parsed' => $brief !== null ? $parsed : null,
            'campaign_caption' => $campaignCaption,
            'campaign_caption_required' => $campaignCaptionRequired,
            'campaign_hashtags' => $campaignHashtags,
            'campaign_hashtags_required' => $campaignHashtagsRequired,
            'campaign_ost' => $campaignOst,
            'campaign_ost_required' => $campaignOstRequired,
            'ost_hint' => $validated['ost_hint'] ?? null,
            'notes' => $validated['notes'] ?? null,
            // Batch 15 — Viral Intelligence: pattern interrupts
            // ON unless explicitly off (the worker treats a missing
            // key as ON too — like auto colour grade, no wizard
            // toggle); loop-perfect OFF unless explicitly on.
            'pattern_interrupts' => $validated['pattern_interrupts'] ?? true,
            'loop_perfect' => $validated['loop_perfect'] ?? false,
            // Batch 16 — Captions/Text Intelligence: all five ON
            // unless explicitly off (the worker treats a missing key
            // as ON too — no wizard toggles).
            'face_aware_captions' => $validated['face_aware_captions'] ?? true,
            'speaker_colours' => $validated['speaker_colours'] ?? true,
            'emotion_emphasis' => $validated['emotion_emphasis'] ?? true,
            'dynamic_headline' => $validated['dynamic_headline'] ?? true,
            'scroll_stopper' => $validated['scroll_stopper'] ?? true,
            // Batch 17 — Quality: all three ON unless explicitly
            // off (the worker treats a missing key as ON too — no
            // wizard toggles).
            'stabilization' => $validated['stabilization'] ?? true,
            'denoise_cleanup' => $validated['denoise_cleanup'] ?? true,
            'speed_ramps' => $validated['speed_ramps'] ?? true,
            // Batch 18 — Workflow: manual windows (stored in the
            // order given, as floats) + series / parts (title
            // trimmed, null when empty). Absent on jobs made before
            // this batch, where the worker auto-selects as before.
            'manual_windows' => ! empty($validated['manual_windows'])
                ? array_values(array_map(fn ($w) => [
                    'start' => (float) $w['start'],
                    'end' => (float) $w['end'],
                ], $validated['manual_windows']))
                : null,
            'series_parts' => isset($validated['series_parts']) ? (int) $validated['series_parts'] : null,
            'series_title' => isset($validated['series_title']) && trim($validated['series_title']) !== ''
                ? trim($validated['series_title'])
                : null,
            // AI hook rewrite (List #2 item 8): ON unless
            // explicitly off (the worker treats a missing key as
            // ON too — Step 2 toggle, default ON).
            'ai_hook_rewrite' => $validated['ai_hook_rewrite'] ?? true,
            // Batch 19 — prompt moment search (optional; empty =
            // normal auto-selection) + B-roll (per-job toggle,
            // default OFF — stock footage only when the user
            // turns it on for that video).
            'moment_prompt' => isset($validated['moment_prompt'])
                && trim((string) $validated['moment_prompt']) !== ''
                ? trim((string) $validated['moment_prompt'])
                : null,
            'b_roll' => $validated['b_roll'] ?? false,
            // Batch 21: a user-picked B-roll clip (Stock Library).
            // Stored verbatim; the worker re-checks the host.
            'b_roll_video_url' => isset($validated['b_roll_video_url'])
                && trim((string) $validated['b_roll_video_url']) !== ''
                ? trim((string) $validated['b_roll_video_url'])
                : null,
            // Batch 22 — AI voiceover / voice clone + overdub /
            // dubbing / background removal. All default OFF; the
            // worker treats a missing key as the default, so old
            // jobs render exactly as before. voiceover_text null =
            // narrate the clip's hook/title; voiceover_voice null =
            // Gemini default "Kore" (resolved worker-side);
            // background_mode defaults to 'blur'; background_color
            // is stored only as a #rrggbb hex (validated in
            // JobSettingsRules) and only used for mode 'solid'.
            'voiceover' => $validated['voiceover'] ?? false,
            'voiceover_text' => isset($validated['voiceover_text'])
                && trim((string) $validated['voiceover_text']) !== ''
                ? trim((string) $validated['voiceover_text'])
                : null,
            'voiceover_voice' => isset($validated['voiceover_voice'])
                && trim((string) $validated['voiceover_voice']) !== ''
                ? trim((string) $validated['voiceover_voice'])
                : null,
            'voice_clone_id' => isset($validated['voice_clone_id'])
                && trim((string) $validated['voice_clone_id']) !== ''
                ? trim((string) $validated['voice_clone_id'])
                : null,
            'overdub_text' => isset($validated['overdub_text'])
                && trim((string) $validated['overdub_text']) !== ''
                ? trim((string) $validated['overdub_text'])
                : null,
            'dubbing' => $validated['dubbing'] ?? false,
            'dubbing_language' => isset($validated['dubbing_language'])
                && trim((string) $validated['dubbing_language']) !== ''
                ? trim((string) $validated['dubbing_language'])
                : null,
            'background_removal' => $validated['background_removal'] ?? false,
            'background_mode' => $validated['background_mode'] ?? 'blur',
            'background_color' => isset($validated['background_color'])
                && trim((string) $validated['background_color']) !== ''
                ? trim((string) $validated['background_color'])
                : null,
            // Batch 23: 4K export + AI upscaling + faceless video +
            // eye contact + AI avatars. (export_resolution lives
            // with the Batch 11 tier block below — same resolved
            // value, kept in sync with export_quality.) ai_upscale
            // is a request only: no GPU exists on this server, so
            // the worker honestly no-ops with a note line (never
            // fake upscaled output). faceless builds the clip from
            // stock footage + TTS narration (no face on camera);
            // faceless_script null = narrate the hook/title.
            // eye_contact requests a CORRECTION; gaze scoring
            // itself is computed always and stored on the clip —
            // the correction is honestly unavailable on this
            // CPU-only server. avatar_id is our Avatar row id (as
            // a string); the worker looks the avatar + provider key
            // up and renders normally with an honest note when no
            // provider is configured.
            'ai_upscale' => $validated['ai_upscale'] ?? false,
            'faceless' => $validated['faceless'] ?? false,
            'faceless_script' => isset($validated['faceless_script'])
                && trim((string) $validated['faceless_script']) !== ''
                ? trim((string) $validated['faceless_script'])
                : null,
            'eye_contact' => $validated['eye_contact'] ?? false,
            'avatar_id' => isset($validated['avatar_id'])
                && trim((string) $validated['avatar_id']) !== ''
                ? trim((string) $validated['avatar_id'])
                : null,
            'layout' => $validated['layout'] ?? 'center_crop',
            'content_type' => $validated['content_type'] ?? 'general',
            'quality' => $validated['quality'] ?? 'standard',
            // Batch 11: export tier. export_quality is what the user
            // asked for (or their effective tier when omitted);
            // max_export_height is the cap the worker renders at —
            // computed SERVER-SIDE from the user's effective plan
            // (min of requested and cap), never trusted from the
            // client. The tier caps resolution + bitrate only; the
            // Batch 2 base quality (CRF 18 etc.) is unchanged.
            // Batch 23: export_resolution is the same resolved value
            // (see resolvedExportResolution) — export_quality is
            // kept in sync for old clients and the worker.
            'export_quality' => self::resolvedExportResolution($validated, $user),
            'export_resolution' => self::resolvedExportResolution($validated, $user),
            'max_export_height' => min(
                Plan::TIER_HEIGHTS[self::resolvedExportResolution($validated, $user)] ?? 720,
                PlanService::effectiveMaxExportHeight($user),
            ),
            'source_type' => $sourceType,
            'source_url' => $sourceUrl,
            'source_path' => $sourcePath,
        ];
    }

    /**
     * Batch 23: the job's resolved export resolution — the
     * REQUEST (export_resolution wins, export_quality is the old
     * name) capped at the user's effective tier, so a stored job
     * can never ask the worker for more than the plan allows.
     * Omitted = the user's effective tier. The gate in store() /
     * storeBulk() already 422s an above-tier request; this is the
     * belt-and-braces server-side cap for the stored settings.
     */
    private static function resolvedExportResolution(array $validated, User $user): string
    {
        $cap = PlanService::effectiveMaxExportHeight($user);
        $capLabel = $cap >= 2160 ? '2160p' : ($cap >= 1080 ? '1080p' : '720p');
        $requested = $validated['export_resolution'] ?? $validated['export_quality'] ?? null;
        if ($requested === null) {
            return $capLabel;
        }
        $requestedHeight = Plan::TIER_HEIGHTS[$requested] ?? 720;

        return $requestedHeight >= $cap ? $capLabel : $requested;
    }

    /**
     * Batch 23: an avatar_id must be an Avatar the user owns —
     * another user's id is a 422, never a leak (same posture as
     * the project-ownership check in store()).
     */
    private function checkAvatarOwnership(User $user, array $validated): ?\Illuminate\Http\JsonResponse
    {
        $avatarId = trim((string) ($validated['avatar_id'] ?? ''));
        if ($avatarId === '') {
            return null;
        }
        $exists = Avatar::where('id', $avatarId)
            ->where('user_id', $user->id)
            ->exists();
        if (! $exists) {
            return response()->json([
                'error' => 'validation_error',
                'message' => 'avatar_id must be an avatar you own.',
            ], 422);
        }

        return null;
    }

    /**
     * Batch 9: the style-derived OST position default (see
     * buildSettings). Kept as its own method so the map is stated
     * once and tests can pin it: bold_bar -> top, lower_third ->
     * bottom, big_centre -> centre.
     */
    public static function defaultOstPosition(string $headlineStyle): string
    {
        return match ($headlineStyle) {
            'lower_third' => 'bottom',
            'big_centre' => 'centre',
            default => 'top',
        };
    }

    /**
     * Batch 9: probe an uploaded music-bed file with ffprobe. Returns
     * true when the file has an audio stream, false when it is not
     * audio at all, and null when ffprobe is unavailable — in that
     * case the upload is accepted and the worker validates it instead
     * (same "ffprobe missing" posture as probeVideo).
     */
    private function probeAudio(string $absolutePath): ?bool
    {
        $ffprobe = trim((string) shell_exec('command -v ffprobe'));
        if ($ffprobe === '') {
            return null;
        }
        $command = escapeshellcmd($ffprobe)
            .' -v error -show_streams -of json '
            .escapeshellarg($absolutePath);
        $output = shell_exec($command);
        if ($output === null || $output === '') {
            return false;
        }
        $data = json_decode($output, true);
        if (! is_array($data) || empty($data['streams'])) {
            return false;
        }
        foreach ($data['streams'] as $stream) {
            if (($stream['codec_type'] ?? null) === 'audio') {
                return true;
            }
        }

        return false;
    }

    /**
     * Batch 9: reject a music-bed upload that is not audio. Probes
     * the file BEFORE any job is created; returns a 422 response or
     * null when the file is fine (or absent / unprobeable).
     */
    private function checkMusicBed(Request $request): ?\Illuminate\Http\JsonResponse
    {
        if (! $request->hasFile('music_bed')) {
            return null;
        }
        $probe = $this->probeAudio($request->file('music_bed')->getPathname());
        if ($probe === false) {
            return response()->json([
                'error' => 'validation_error',
                'message' => 'The music bed file is not an audio file (FFprobe could not read an audio stream).',
            ], 422);
        }

        return null;
    }

    /**
     * Batch 9: store an already-validated music-bed upload under
     * music-beds/{job_id}/ on the LOCAL disk and record its path +
     * original name on the job. No file uploaded = nothing stored
     * and both columns stay null ("No music bed").
     */
    private function storeMusicBed(Request $request, ProcessingJob $job): void
    {
        if (! $request->hasFile('music_bed')) {
            return;
        }
        $file = $request->file('music_bed');
        $extension = strtolower($file->getClientOriginalExtension());
        $storedFilename = Str::uuid()->toString().'.'.$extension;
        $relativePath = "music-beds/{$job->id}/{$storedFilename}";
        Storage::disk('local')->putFileAs("music-beds/{$job->id}", $file, $storedFilename);
        $job->update([
            'music_bed_path' => $relativePath,
            'music_bed_name' => $file->getClientOriginalName(),
        ]);
    }

    /**
     * Batch 21: use a saved Stock Library track as the job's music
     * bed. The track file is COPIED into music-beds/{job_id}/ (the
     * library file stays untouched for other jobs). An uploaded
     * music_bed file wins when both are sent. A track that is not
     * the user's (or whose file is gone) is ignored — the job is
     * created without a bed rather than failing the whole request
     * (the library row was validated at save time; a missing file
     * is a storage problem, not a user error).
     */
    private function storeLibraryMusic(Request $request, ProcessingJob $job): void
    {
        if ($request->hasFile('music_bed') || empty($request->input('library_music_id'))) {
            return;
        }
        $track = LibraryMusic::where('id', $request->input('library_music_id'))
            ->where('user_id', $request->user()->id)
            ->first();
        if ($track === null || ! Storage::disk('local')->exists($track->local_path)) {
            return;
        }
        $extension = strtolower(pathinfo($track->local_path, PATHINFO_EXTENSION)) ?: 'mp3';
        $relativePath = "music-beds/{$job->id}/".Str::uuid()->toString().'.'.$extension;
        Storage::disk('local')->copy($track->local_path, $relativePath);
        $job->update([
            'music_bed_path' => $relativePath,
            'music_bed_name' => $track->title.' — '.$track->creator,
        ]);
    }

    public function show(Request $request, ProcessingJob $job)
    {
        $this->authorize('view', $job->project);

        $job->load('clips');

        // Batch 11: queue position + estimated wait (null once the
        // job is terminal — there is nothing left to wait for).
        $arr = $job->toUserArray();
        $arr['queue'] = QueueEstimate::forJob($job);

        return response()->json(['job' => $arr]);
    }

    /**
     * Batch 19 — GET /api/v1/jobs/{job}/transcript
     * The Whisper transcript the worker uploaded after
     * transcription, for the transcript editor. `segments` is null
     * when the job has no transcript yet (silent source, or made
     * before this batch) — the editor shows an honest empty state
     * for those instead of fake text.
     */
    public function transcript(Request $request, ProcessingJob $job)
    {
        $this->authorize('view', $job->project);

        return response()->json([
            'segments' => $job->transcript_segments,
        ]);
    }

    /**
     * POST /api/v1/jobs/{job}/cancel
     * Cancels a job. A job that has not started processing yet (uploaded /
     * queued) goes straight to 'cancelled' — no worker is involved, so
     * there is nothing to stop. An in-flight job goes to 'cancelling' and
     * the worker moves it to 'cancelled' at its next stage boundary (it
     * checks the job state before rendering each clip). Terminal jobs
     * cannot be cancelled.
     */
    public function cancel(Request $request, ProcessingJob $job)
    {
        $this->authorize('update', $job->project);

        if ($job->isTerminal()) {
            return response()->json([
                'error' => 'invalid_state',
                'message' => "Job is already {$job->state} and cannot be cancelled.",
            ], 422);
        }

        // Not started yet: cancel immediately, no worker round-trip.
        $target = in_array($job->state, [
            ProcessingJob::STATE_UPLOADED,
            ProcessingJob::STATE_QUEUED,
        ], true)
            ? ProcessingJob::STATE_CANCELLED
            : ProcessingJob::STATE_CANCELLING;

        // Notifications (2026-12-06): remember WHY this job was
        // cancelled, so the push + bell still carry the reason when
        // the worker finalises an in-flight cancel later. Set before
        // transitionTo — it saves, so the reason is persisted with
        // the state change.
        $job->cancellation_reason = 'You cancelled this job.';

        try {
            $job->transitionTo($target);
        } catch (InvalidArgumentException $e) {
            return response()->json([
                'error' => 'invalid_state',
                'message' => $e->getMessage(),
            ], 422);
        }

        // Web Push (2026-12-02): a job cancelled outright here never
        // reaches the worker, so no worker report will ever notify
        // it — push at this transition instead. (An in-flight job
        // goes to 'cancelling' and is pushed when the worker
        // finalises it in MuseJobController.) The bell gets the same
        // cancelled row here (2026-12-06: every event has a bell
        // row now, not just ready/failed).
        //
        // Full coverage (2026-12-06): a job in a multi-job bulk
        // batch gets NO per-job bell + push here — the batch gets
        // ONE summary when its last job finishes.
        if ($target === ProcessingJob::STATE_CANCELLED) {
            if (BulkJobNotifier::isBulkGroup($job->fresh())) {
                BulkJobNotifier::maybeDispatchSummary($job->fresh());
            } else {
                Notification::firstOrCreate(
                    [
                        'user_id' => $job->user_id,
                        'job_id' => $job->id,
                        'type' => Notification::TYPE_JOB_CANCELLED,
                    ],
                    [
                        'title' => "Job #{$job->id} was cancelled",
                        'body' => 'You cancelled this job.',
                        'link' => "/jobs/{$job->id}",
                    ]
                );
                PushDispatcher::dispatchJobEvent(
                    $job->fresh(),
                    PushDispatcher::EVENT_JOB_CANCELLED,
                    'You cancelled this job.',
                );
            }
        }

        return response()->json(['job' => $job->fresh()->toUserArray()]);
    }

    /**
     * POST /api/v1/jobs/{job}/retry
     * Re-queues a failed job. Only 'failed' jobs can be retried — the
     * state machine enforces this (ProcessingJob::VALID_TRANSITIONS).
     */
    public function retry(Request $request, ProcessingJob $job)
    {
        $this->authorize('update', $job->project);

        try {
            $job->transitionTo(ProcessingJob::STATE_QUEUED);
        } catch (InvalidArgumentException $e) {
            return response()->json([
                'error' => 'invalid_state',
                'message' => $e->getMessage(),
            ], 422);
        }

        // No re-dispatch needed: the Muse worker polls Queued jobs and
        // picks this one up on its next pass.

        return response()->json(['job' => $job->fresh()->toUserArray()]);
    }

    /**
     * PATCH /api/v1/jobs/{job}/campaign-checks — tick the manual
     * brief checks (Batch 12). The brief lines the user flagged as
     * things to verify by eye are the ones the system CANNOT verify
     * itself (visual / subjective rules); the user ticks each one
     * before submitting. Only checks derived from the job's own
     * brief are accepted — a check id that is not one of them is
     * ignored, so a client can never invent a checked item.
     */
    public function updateCampaignChecks(Request $request, ProcessingJob $job)
    {
        $this->authorize('update', $job->project);

        $validated = $request->validate([
            'manual_checks' => ['required', 'array'],
            'manual_checks.*.id' => ['required', 'string'],
            'manual_checks.*.checked' => ['required', 'boolean'],
        ]);

        $fresh = CampaignChecklist::manualChecksForJob($job->settings ?? []);
        $byId = [];
        foreach ($fresh as $check) {
            $byId[$check['id']] = $check;
        }
        foreach ($validated['manual_checks'] as $sent) {
            if (isset($byId[$sent['id']])) {
                $byId[$sent['id']]['checked'] = (bool) $sent['checked'];
            }
        }

        $job->campaign_manual_checks = array_values($byId);
        $job->save();

        return response()->json(['job' => $job->fresh()->toUserArray()]);
    }

    /**
     * Allowed link sources: YouTube, TikTok, Google Drive, or a direct
     * video-file URL. Anything else is rejected — the worker must never be
     * asked to fetch an arbitrary URL.
     */
    /**
     * Batch 3: normalise the export_ratios list for storage. Batch 13:
     * one ratio in, same ratio out — the job's own aspect_ratio
     * renders first and 9:16 is NO LONGER force-included (the user
     * removed the multi-ratio option). Duplicates are dropped, and
     * anything outside the validated set is ignored — validation
     * already rejected those, so this is defence in depth for callers
     * that build settings without the rules (presets are validated
     * too, but a stored preset predates this field).
     */
    private static function normaliseExportRatios(mixed $ratios, string $primary): array
    {
        $allowed = ['9:16', '1:1', '16:9', '4:5'];
        $out = [];
        foreach ([$primary, ...(is_array($ratios) ? $ratios : [])] as $ratio) {
            if (is_string($ratio) && in_array($ratio, $allowed, true) && ! in_array($ratio, $out, true)) {
                $out[] = $ratio;
            }
        }
        // The primary ratio is always in the allowed set, so $out is
        // never empty in practice — the fallback only guards a caller
        // that passed a primary outside the set.
        return $out !== [] ? $out : [$primary];
    }

    // Batch 25: public static for the same reuse reason as
    // buildSettings above (pure function of the URL).
    public static function isAllowedSourceUrl(string $url): bool
    {
        $host = strtolower(parse_url($url, PHP_URL_HOST) ?? '');
        $host = preg_replace('/^www\./', '', $host);
        $allowedHosts = ['youtube.com', 'youtu.be', 'tiktok.com', 'vt.tiktok.com',
            'drive.google.com', 'docs.google.com'];
        if (in_array($host, $allowedHosts, true)) {
            return true;
        }
        $path = strtolower(parse_url($url, PHP_URL_PATH) ?? '');

        return (bool) preg_match('/\.(mp4|mov|mkv|webm)$/', $path);
    }

    /**
     * Probe a local video file with ffprobe. Returns
     * [duration, width, height, fps, video_codec, audio_codec] or null
     * when ffprobe is unavailable / the file is not a playable video.
     * When ffprobe is missing entirely, returns a nulls array so the
     * upload is accepted and the worker probes it instead (the worker
     * fails the job with the exact reason if the file is invalid).
     */
    private function probeVideo(string $absolutePath): ?array
    {
        $ffprobe = trim((string) shell_exec('command -v ffprobe'));
        if ($ffprobe === '') {
            return ['duration' => null, 'width' => null, 'height' => null,
                'fps' => null, 'video_codec' => null, 'audio_codec' => null];
        }
        $command = escapeshellcmd($ffprobe)
            .' -v error -show_format -show_streams -of json '
            .escapeshellarg($absolutePath);
        $output = shell_exec($command);
        if ($output === null || $output === '') {
            return null;
        }
        $data = json_decode($output, true);
        if (! is_array($data) || empty($data['streams'])) {
            return null;
        }
        $video = null;
        $audio = null;
        foreach ($data['streams'] as $stream) {
            if ($stream['codec_type'] === 'video' && $video === null) {
                $video = $stream;
            }
            if ($stream['codec_type'] === 'audio' && $audio === null) {
                $audio = $stream;
            }
        }
        if ($video === null) {
            return null;
        }
        $duration = (float) ($data['format']['duration'] ?? $video['duration'] ?? 0);
        if ($duration <= 0) {
            return null;
        }
        $fps = 0.0;
        if (! empty($video['avg_frame_rate']) && str_contains($video['avg_frame_rate'], '/')) {
            [$num, $den] = explode('/', $video['avg_frame_rate']);
            $fps = ((float) $den) > 0 ? ((float) $num) / ((float) $den) : 0.0;
        }

        return [
            'duration' => $duration,
            'width' => (int) ($video['width'] ?? 0),
            'height' => (int) ($video['height'] ?? 0),
            'fps' => $fps,
            'video_codec' => $video['codec_name'] ?? null,
            'audio_codec' => $audio['codec_name'] ?? null,
        ];
    }
}
