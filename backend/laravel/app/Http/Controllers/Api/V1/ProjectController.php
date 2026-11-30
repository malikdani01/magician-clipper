<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Http\Requests\StoreProjectRequest;
use App\Http\Requests\UpdateProjectRequest;
use App\Models\Project;
use App\Models\Workspace;
use Illuminate\Http\Request;

class ProjectController extends Controller
{
    /**
     * Batch 23: list projects from ALL workspaces the user is a
     * member of (their own projects anywhere + shared-workspace
     * projects), each with a `workspace` object carrying the
     * requesting user's role in it. Projects in workspaces the
     * user is not in never appear. Single-user behaviour is
     * unchanged: with no team, this is exactly their own projects
     * (workspace_id NULL = their personal workspace).
     */
    public function index(Request $request)
    {
        $user = $request->user();

        $projects = Project::accessibleBy($user)
            ->withCount(['mediaAssets', 'clips', 'processingJobs'])
            ->latest()
            ->paginate(20);

        $projects->getCollection()->transform(function (Project $project) use ($user) {
            return $project->setAttribute('workspace', $project->workspaceArrayFor($user));
        });

        return response()->json($projects);
    }

    public function store(StoreProjectRequest $request)
    {
        $user = $request->user();
        $workspaceId = $request->validated('workspace_id');

        if ($workspaceId !== null) {
            $workspace = Workspace::findOrFail($workspaceId);
            // Not a member at all -> 422 (bad workspace choice);
            // member but viewer -> 403 (viewers are read-only).
            if (! $workspace->isMember($user)) {
                return response()->json([
                    'error' => 'validation_error',
                    'message' => 'workspace_id must be a workspace you belong to.',
                ], 422);
            }
            if ($workspace->roleFor($user) === Workspace::ROLE_VIEWER) {
                return response()->json([
                    'error' => 'forbidden',
                    'message' => 'Viewers cannot create projects in this workspace.',
                ], 403);
            }
        }

        $project = $user->projects()->create([
            // Batch 23: NULL = the owner's personal workspace.
            'workspace_id' => $workspaceId,
            'title' => $request->validated('title'),
            'description' => $request->validated('description'),
            'content_type' => $request->validated('content_type', 'general'),
            'status' => Project::STATUS_DRAFT,
        ]);

        $project->setAttribute('workspace', $project->workspaceArrayFor($user));

        return response()->json(['project' => $project], 201);
    }

    public function show(Request $request, Project $project)
    {
        $this->authorize('view', $project);

        $project->load(['mediaAssets', 'processingJobs', 'clips', 'exports']);
        $project->setAttribute('workspace', $project->workspaceArrayFor($request->user()));

        return response()->json(['project' => $project]);
    }

    public function update(UpdateProjectRequest $request, Project $project)
    {
        $this->authorize('update', $project);

        $project->update($request->validated());

        $fresh = $project->fresh();
        $fresh->setAttribute('workspace', $fresh->workspaceArrayFor($request->user()));

        return response()->json(['project' => $fresh]);
    }

    public function destroy(Request $request, Project $project)
    {
        $this->authorize('delete', $project);

        // Deleting a project cascades to its media, jobs, clips and exports
        // (foreign keys). Stored files are removed by a cleanup job in
        // Phase 3; originals are never deleted silently mid-processing.
        $project->delete();

        return response()->json(['message' => 'Project deleted.'], 200);
    }

    /**
     * POST /api/v1/projects/{project}/analyze — Phase 3.
     * Starts a processing job (probe -> transcribe -> analyze -> render).
     * Requires the Python video-engine; no fake progress is ever returned.
     */
    public function analyze(Request $request, Project $project)
    {
        $this->authorize('view', $project);

        return $this->notImplemented(
            'Video analysis is not implemented yet (Phase 3). The video engine must be running and a media asset uploaded first.'
        );
    }
}
