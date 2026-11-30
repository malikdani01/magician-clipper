<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;

class Workspace extends Model
{
    use HasFactory;

    public const ROLE_OWNER = 'owner';
    public const ROLE_EDITOR = 'editor';
    public const ROLE_VIEWER = 'viewer';

    public const ROLES = [
        self::ROLE_OWNER,
        self::ROLE_EDITOR,
        self::ROLE_VIEWER,
    ];

    /** Roles an owner may invite / assign. 'owner' is never granted
     * by invite or role change — there is exactly one owner, the
     * workspace creator, so ownership can never be duplicated or
     * transferred by accident. */
    public const ASSIGNABLE_ROLES = [
        self::ROLE_EDITOR,
        self::ROLE_VIEWER,
    ];

    protected $fillable = [
        'name',
        'owner_id',
        'is_personal',
    ];

    protected function casts(): array
    {
        return [
            'owner_id' => 'integer',
            'is_personal' => 'boolean',
        ];
    }

    public function owner()
    {
        return $this->belongsTo(User::class, 'owner_id');
    }

    public function members()
    {
        return $this->hasMany(WorkspaceMember::class);
    }

    public function users()
    {
        return $this->belongsToMany(User::class, 'workspace_members')
            ->withPivot('role')
            ->withTimestamps();
    }

    public function invitations()
    {
        return $this->hasMany(WorkspaceInvitation::class);
    }

    public function projects()
    {
        return $this->hasMany(Project::class);
    }

    /**
     * This user's role in the workspace, or null when they are not
     * a member. The owner row always carries 'owner'.
     */
    public function roleFor(User $user): ?string
    {
        $member = $this->members()->where('user_id', $user->id)->first();

        return $member?->role;
    }

    public function isMember(User $user): bool
    {
        return $this->roleFor($user) !== null;
    }

    public function isOwner(User $user): bool
    {
        return $this->owner_id === $user->id;
    }

    /**
     * User-facing representation: the workspace + the requesting
     * user's role in it (null is never returned — callers check
     * membership first and 403 non-members).
     */
    public function toUserArray(User $user): array
    {
        return [
            'id' => $this->id,
            'name' => $this->name,
            'owner_id' => $this->owner_id,
            'is_personal' => (bool) $this->is_personal,
            'role' => $this->roleFor($user),
            'members_count' => $this->members()->count(),
            'projects_count' => $this->projects()->count(),
            'created_at' => $this->created_at,
            'updated_at' => $this->updated_at,
        ];
    }
}
