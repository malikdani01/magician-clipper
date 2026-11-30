<?php

namespace App\Policies;

use App\Models\Clip;
use App\Models\User;

class ClipPolicy
{
    /**
     * Batch 23: clips are authorized through their project, like
     * jobs and media — any workspace member may view, owner +
     * editor may change (update / render / delete). A clip in
     * someone else's personal workspace stays owner-only, exactly
     * as before Batch 23.
     */
    public function viewAny(User $user): bool
    {
        return true;
    }

    public function view(User $user, Clip $clip): bool
    {
        return $user->isAdmin() || $clip->project->userCanView($user);
    }

    public function update(User $user, Clip $clip): bool
    {
        return $user->isAdmin() || $clip->project->userCanEdit($user);
    }

    public function render(User $user, Clip $clip): bool
    {
        return $user->isAdmin() || $clip->project->userCanEdit($user);
    }

    public function delete(User $user, Clip $clip): bool
    {
        return $user->isAdmin() || $clip->project->userCanEdit($user);
    }
}
