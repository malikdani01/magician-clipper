<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\Clip;
use App\Models\ProcessingJob;
use App\Models\Project;
use Illuminate\Http\Request;

/**
 * Batch 20 (2026-11-29): the public API (/api/v1/public/*).
 * Called ONLY with a scoped API key (see EnsurePublicApiToken) —
 * never a session token. Every endpoint returns the same curated
 * shapes as the user panel (no internal filesystem paths), and
 * every record is scoped to the key's owner: another user's job,
 * project or clip is a 403, never leaked.
 *
 * Job creation reuses JobController::store verbatim — same
 * validation, same plan/daily limits, same queue — so a key with
 * jobs:create behaves exactly like creating a job in the panel.
 */
class PublicApiController extends Controller
{
    /** GET /api/v1/public/projects — my projects (newest first). */
    public function indexProjects(Request $request)
    {
        return app(ProjectController::class)->index($request);
    }

    /** GET /api/v1/public/projects/{project} — curated, no internals. */
    public function showProject(Request $request, Project $project)
    {
        $this->authorize('view', $project);

        $project->loadCount(['mediaAssets', 'clips', 'processingJobs']);

        return response()->json(['project' => [
            'id' => $project->id,
            'title' => $project->title,
            'description' => $project->description,
            'content_type' => $project->content_type,
            'status' => $project->status,
            'media_assets_count' => $project->media_assets_count,
            'clips_count' => $project->clips_count,
            'jobs_count' => $project->processing_jobs_count,
            'created_at' => $project->created_at,
            'updated_at' => $project->updated_at,
        ]]);
    }

    /** GET /api/v1/public/jobs — my jobs (same shape as /jobs). */
    public function indexJobs(Request $request)
    {
        return app(JobController::class)->index($request);
    }

    /** GET /api/v1/public/jobs/{job} — same shape as /jobs/{job}. */
    public function showJob(Request $request, ProcessingJob $job)
    {
        return app(JobController::class)->show($request, $job);
    }

    /** POST /api/v1/public/jobs — create a job from code. */
    public function storeJob(Request $request)
    {
        return app(JobController::class)->store($request);
    }

    /** GET /api/v1/public/clips/{clip} — curated, no internals. */
    public function showClip(Request $request, Clip $clip)
    {
        $this->authorize('view', $clip);

        return response()->json(['clip' => [
            'id' => $clip->id,
            'project_id' => $clip->project_id,
            'job_id' => $clip->job_id,
            'title' => $clip->title,
            'status' => $clip->status,
            'start_seconds' => $clip->start_seconds,
            'end_seconds' => $clip->end_seconds,
            'duration_seconds' => $clip->duration_seconds,
            'aspect_ratio' => $clip->aspect_ratio,
            'file_size_bytes' => $clip->file_size_bytes,
            'score' => $clip->score,
            'caption_style' => $clip->caption_style,
            'download_url' => url("/api/v1/clips/{$clip->id}/download"),
            'created_at' => $clip->created_at,
        ]]);
    }
}
