<?php

namespace App\Policies;

use App\Models\Project;
use App\Models\User;

class ProjectPolicy
{
    /**
     * Admins can do anything (also enforced by Gate::before in
     * AppServiceProvider). Everyone else is scoped to projects
     * they can see through a workspace (Batch 23).
     *
     * - view: any workspace member (owner | editor | viewer).
     *   A project in someone else's personal workspace
     *   (workspace_id NULL, different owner) is visible only to
     *   its owner — exactly the pre-Batch-23 behaviour.
     * - update / delete: owner + editor only — viewers are
     *   read-only (create/update/delete job/project -> 403).
     *   The project owner in their own personal workspace is
     *   'owner', so single-user behaviour is unchanged.
     */
    public function viewAny(User $user): bool
    {
        return true;
    }

    public function view(User $user, Project $project): bool
    {
        return $user->isAdmin() || $project->userCanView($user);
    }

    public function create(User $user): bool
    {
        return true;
    }

    public function update(User $user, Project $project): bool
    {
        return $user->isAdmin() || $project->userCanEdit($user);
    }

    public function delete(User $user, Project $project): bool
    {
        return $user->isAdmin() || $project->userCanEdit($user);
    }
}
