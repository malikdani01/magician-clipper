<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;

class Project extends Model
{
    use HasFactory;

    public const STATUS_DRAFT = 'draft';
    public const STATUS_PROCESSING = 'processing';
    public const STATUS_READY = 'ready';
    public const STATUS_FAILED = 'failed';

    public const STATUSES = [
        self::STATUS_DRAFT,
        self::STATUS_PROCESSING,
        self::STATUS_READY,
        self::STATUS_FAILED,
    ];

    public const CONTENT_TYPES = [
        'podcast',
        'interview',
        'education',
        'gaming',
        'commentary',
        'story',
        'general',
    ];

    protected $fillable = [
        'user_id',
        'workspace_id',
        'title',
        'description',
        'status',
        'content_type',
    ];

    protected function casts(): array
    {
        return [
            'user_id' => 'integer',
            'workspace_id' => 'integer',
        ];
    }

    public function user()
    {
        return $this->belongsTo(User::class);
    }

    /** Batch 23: the workspace this project lives in (null =
     * the owner's personal workspace — see resolveWorkspace()). */
    public function workspace()
    {
        return $this->belongsTo(Workspace::class);
    }

    /**
     * Batch 23: the workspace this project belongs to. A
     * workspace_id set on the row wins; NULL means the owner's
     * personal workspace, created on demand the first time it is
     * needed (User::personalWorkspace()). No migration backfill
     * ever rewrites existing rows.
     */
    public function resolveWorkspace(): Workspace
    {
        if ($this->workspace_id !== null) {
            // find() on purpose, NOT $this->workspace: loading the
            // relation would make toArray() serialize the relation
            // over the 'workspace' attribute controllers set on
            // the project (see workspaceArrayFor()).
            $workspace = Workspace::find($this->workspace_id);
            if ($workspace !== null) {
                return $workspace;
            }
        }

        return $this->user->personalWorkspace();
    }

    /**
     * Batch 23: this user's role in the project's workspace
     * (owner | editor | viewer), or null when they are not a
     * member. A project in a personal workspace (workspace_id
     * NULL) is visible only to its owner — other users are never
     * members of someone else's personal workspace.
     */
    public function workspaceRoleFor(User $user): ?string
    {
        if ($this->workspace_id !== null) {
            // find() on purpose — see resolveWorkspace(): the
            // relation must not be loaded here.
            return Workspace::find($this->workspace_id)?->roleFor($user);
        }

        return $this->user_id === $user->id ? Workspace::ROLE_OWNER : null;
    }

    /** Batch 23: may this user READ this project? Any member. */
    public function userCanView(User $user): bool
    {
        return $user->isAdmin() || $this->workspaceRoleFor($user) !== null;
    }

    /** Batch 23: may this user CREATE/EDIT/DELETE content in this
     * project (projects, jobs, clips)? Owner + editor only —
     * viewers are read-only. */
    public function userCanEdit(User $user): bool
    {
        if ($user->isAdmin()) {
            return true;
        }

        return in_array($this->workspaceRoleFor($user), [
            Workspace::ROLE_OWNER,
            Workspace::ROLE_EDITOR,
        ], true);
    }

    /**
     * Batch 23: the workspace object for API responses, with the
     * requesting user's role in it.
     */
    public function workspaceArrayFor(User $user): array
    {
        $workspace = $this->resolveWorkspace();

        return [
            'id' => $workspace->id,
            'name' => $workspace->name,
            'owner_id' => $workspace->owner_id,
            'is_personal' => (bool) $workspace->is_personal,
            'role' => $workspace->roleFor($user) ?? $this->workspaceRoleFor($user),
        ];
    }

    /**
     * Batch 23: query scope — projects a user may see: their own
     * projects (any workspace) plus projects in any workspace
     * they are a member of. Projects in other users' personal
     * workspaces (workspace_id NULL, different owner) never match.
     */
    public function scopeAccessibleBy($query, User $user)
    {
        $workspaceIds = $user->memberWorkspaceIds();

        return $query->where(function ($q) use ($user, $workspaceIds) {
            $q->where('user_id', $user->id);
            if ($workspaceIds !== []) {
                $q->orWhereIn('workspace_id', $workspaceIds);
            }
        });
    }

    /**
     * One-time repair for projects created before the live status sync
     * (MuseJobController::updateStatus, 2026-11-23): their jobs finished
     * but the project row stayed "processing" forever, so Dashboard /
     * My Projects kept showing a finished project as Processing. For
     * every project still marked processing, if all its jobs are
     * finished and the latest one completed (or failed), adopt that
     * outcome. Projects with any job still open, with no jobs at all,
     * or whose latest job was cancelled are left alone — exactly like
     * the live sync does. Returns how many projects were flipped.
     */
    public static function backfillFinishedStatuses(): int
    {
        $finished = [
            ProcessingJob::STATE_COMPLETED,
            ProcessingJob::STATE_FAILED,
            ProcessingJob::STATE_CANCELLED,
        ];
        $flipped = 0;
        foreach (self::query()->where('status', self::STATUS_PROCESSING)->get() as $project) {
            $jobs = ProcessingJob::query()->where('project_id', $project->id)->orderBy('id')->get();
            if ($jobs->isEmpty()) {
                continue;
            }
            if ($jobs->contains(fn ($job) => ! in_array($job->state, $finished, true))) {
                continue;
            }
            $latest = $jobs->last();
            $next = match ($latest->state) {
                ProcessingJob::STATE_COMPLETED => self::STATUS_READY,
                ProcessingJob::STATE_FAILED => self::STATUS_FAILED,
                default => null,
            };
            if ($next !== null && $project->status !== $next) {
                $project->update(['status' => $next]);
                $flipped++;
            }
        }

        return $flipped;
    }

    public function mediaAssets()
    {
        return $this->hasMany(MediaAsset::class);
    }

    public function processingJobs()
    {
        return $this->hasMany(ProcessingJob::class);
    }

    public function clips()
    {
        return $this->hasMany(Clip::class);
    }

    public function exports()
    {
        return $this->hasMany(Export::class);
    }
}
