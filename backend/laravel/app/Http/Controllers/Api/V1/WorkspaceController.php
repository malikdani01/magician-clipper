<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\User;
use App\Models\Workspace;
use App\Models\WorkspaceInvitation;
use App\Models\WorkspaceMember;
use Illuminate\Http\Request;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

/**
 * Batch 23 (2026-11-30): team workspaces.
 *
 * - GET /api/v1/workspaces — workspaces I am a member of, with my
 *   role in each. Listing creates my personal workspace on demand
 *   when it does not exist yet (User::personalWorkspace()).
 * - POST /api/v1/workspaces — create a team workspace; the creator
 *   becomes its owner member.
 * - GET /api/v1/workspaces/{id} — members only; a non-member gets
 *   403, never another workspace's data.
 * - PATCH /api/v1/workspaces/{id} — rename; owner only.
 * - DELETE /api/v1/workspaces/{id} — owner only; refused with an
 *   honest 422 when it is the owner's personal workspace or when
 *   it still has projects (user data is never cascade-deleted
 *   silently — move or delete the projects first).
 * - GET /api/v1/workspaces/{id}/members — any member.
 * - POST /api/v1/workspaces/{id}/members — owner only; creates an
 *   invitation (token + 7-day expiry). DECISION: an invitation
 *   NEVER creates a membership by itself, even when the invited
 *   email already belongs to a registered user — membership
 *   happens only on accept (POST /invitations/{token}/accept).
 *   One code path, no surprise access for someone who never
 *   accepted. Invites are for editor|viewer only — 'owner' can
 *   never be granted by invite (exactly one owner: the creator).
 * - DELETE /api/v1/workspaces/{id}/members/{user} — owner only;
 *   the owner cannot remove themselves.
 * - PATCH /api/v1/workspaces/{id}/members/{user} — owner only;
 *   editor <-> viewer. The owner's own role can never change.
 * - POST /api/v1/invitations/{token}/accept — the authenticated
 *   user accepts; their email must match the invited email.
 *   Expired / already-accepted -> honest 422.
 *
 * Roles (enforced server-side, here and in ProjectPolicy /
 * ClipPolicy / JobController): viewer = read-only, editor =
 * create/edit, owner = everything (members + workspace delete).
 */
class WorkspaceController extends Controller
{
    private function forbidden(): \Illuminate\Http\JsonResponse
    {
        return response()->json([
            'error' => 'forbidden',
            'message' => 'You are not a member of this workspace.',
        ], 403);
    }

    private function requireMember(Request $request, Workspace $workspace): ?\Illuminate\Http\JsonResponse
    {
        if (! $workspace->isMember($request->user())) {
            return $this->forbidden();
        }

        return null;
    }

    private function requireOwner(Request $request, Workspace $workspace): ?\Illuminate\Http\JsonResponse
    {
        if (! $workspace->isOwner($request->user())) {
            return response()->json([
                'error' => 'forbidden',
                'message' => 'Only the workspace owner can do this.',
            ], 403);
        }

        return null;
    }

    public function index(Request $request)
    {
        $user = $request->user();
        // Listing creates the personal workspace on demand.
        $user->personalWorkspace();

        $workspaces = Workspace::whereIn('id', $user->memberWorkspaceIds())
            ->withCount(['members', 'projects'])
            ->orderByDesc('is_personal')
            ->orderBy('created_at')
            ->get()
            ->map(fn (Workspace $workspace) => $workspace->toUserArray($user))
            ->all();

        return response()->json(['workspaces' => $workspaces]);
    }

    public function store(Request $request)
    {
        $validated = $request->validate([
            'name' => ['required', 'string', 'max:100'],
        ]);

        $workspace = Workspace::create([
            'name' => $validated['name'],
            'owner_id' => $request->user()->id,
            'is_personal' => false,
        ]);
        WorkspaceMember::create([
            'workspace_id' => $workspace->id,
            'user_id' => $request->user()->id,
            'role' => Workspace::ROLE_OWNER,
        ]);

        return response()->json(
            ['workspace' => $workspace->fresh()->toUserArray($request->user())],
            201
        );
    }

    public function show(Request $request, Workspace $workspace)
    {
        if (($error = $this->requireMember($request, $workspace)) !== null) {
            return $error;
        }

        $data = $workspace->toUserArray($request->user());
        $data['members'] = $this->membersArray($workspace);

        return response()->json(['workspace' => $data]);
    }

    public function update(Request $request, Workspace $workspace)
    {
        if (($error = $this->requireOwner($request, $workspace)) !== null) {
            return $error;
        }

        $validated = $request->validate([
            'name' => ['required', 'string', 'max:100'],
        ]);

        $workspace->update(['name' => $validated['name']]);

        return response()->json(
            ['workspace' => $workspace->fresh()->toUserArray($request->user())]
        );
    }

    public function destroy(Request $request, Workspace $workspace)
    {
        if (($error = $this->requireOwner($request, $workspace)) !== null) {
            return $error;
        }

        if ($workspace->is_personal) {
            return response()->json([
                'error' => 'validation_error',
                'message' => 'A personal workspace cannot be deleted.',
            ], 422);
        }

        if ($workspace->projects()->exists()) {
            return response()->json([
                'error' => 'validation_error',
                'message' => 'This workspace still has projects. Move or delete its projects first.',
            ], 422);
        }

        // Memberships + invitations cascade (foreign keys); no
        // project data is touched — the guard above already proved
        // there is none left in this workspace.
        $workspace->delete();

        return response()->json(['message' => 'Workspace deleted.'], 200);
    }

    // -- Members + invitations -------------------------------------

    private function membersArray(Workspace $workspace): array
    {
        return $workspace->members()->with('user')->orderBy('id')->get()->map(function (WorkspaceMember $member) {
            return [
                'user_id' => $member->user_id,
                'name' => $member->user?->name,
                'email' => $member->user?->email,
                'role' => $member->role,
                'joined_at' => $member->created_at,
            ];
        })->all();
    }

    public function members(Request $request, Workspace $workspace)
    {
        if (($error = $this->requireMember($request, $workspace)) !== null) {
            return $error;
        }

        return response()->json(['members' => $this->membersArray($workspace)]);
    }

    public function invite(Request $request, Workspace $workspace)
    {
        if (($error = $this->requireOwner($request, $workspace)) !== null) {
            return $error;
        }

        $validated = $request->validate([
            'email' => ['required', 'email', 'max:255'],
            'role' => ['required', 'string', Rule::in(Workspace::ASSIGNABLE_ROLES)],
        ]);
        $email = strtolower(trim($validated['email']));

        $existingUser = User::where('email', $email)->first();
        if ($existingUser !== null
            && $workspace->members()->where('user_id', $existingUser->id)->exists()) {
            return response()->json([
                'error' => 'validation_error',
                'message' => 'That user is already a member of this workspace.',
            ], 422);
        }

        if (WorkspaceInvitation::where('workspace_id', $workspace->id)
            ->where('email', $email)
            ->whereNull('accepted_at')
            ->where('expires_at', '>', now())
            ->exists()) {
            return response()->json([
                'error' => 'validation_error',
                'message' => 'There is already a pending invitation for that email.',
            ], 422);
        }

        $invitation = WorkspaceInvitation::create([
            'workspace_id' => $workspace->id,
            'email' => $email,
            'role' => $validated['role'],
            'token' => Str::random(64),
            'invited_by' => $request->user()->id,
            'expires_at' => now()->addDays(7),
        ]);

        return response()->json(['invitation' => $invitation->toUserArray()], 201);
    }

    public function removeMember(Request $request, Workspace $workspace, User $user)
    {
        if (($error = $this->requireOwner($request, $workspace)) !== null) {
            return $error;
        }

        if ($user->id === $workspace->owner_id) {
            return response()->json([
                'error' => 'validation_error',
                'message' => 'The workspace owner cannot be removed.',
            ], 422);
        }

        $member = $workspace->members()->where('user_id', $user->id)->first();
        if ($member === null) {
            return response()->json([
                'error' => 'not_found',
                'message' => 'That user is not a member of this workspace.',
            ], 404);
        }

        $member->delete();

        return response()->json(['message' => 'Member removed.'], 200);
    }

    public function updateMember(Request $request, Workspace $workspace, User $user)
    {
        if (($error = $this->requireOwner($request, $workspace)) !== null) {
            return $error;
        }

        $validated = $request->validate([
            'role' => ['required', 'string', Rule::in(Workspace::ASSIGNABLE_ROLES)],
        ]);

        if ($user->id === $workspace->owner_id) {
            return response()->json([
                'error' => 'validation_error',
                'message' => 'The workspace owner role cannot be changed.',
            ], 422);
        }

        $member = $workspace->members()->where('user_id', $user->id)->first();
        if ($member === null) {
            return response()->json([
                'error' => 'not_found',
                'message' => 'That user is not a member of this workspace.',
            ], 404);
        }

        $member->update(['role' => $validated['role']]);

        return response()->json(['member' => [
            'user_id' => $member->user_id,
            'name' => $user->name,
            'email' => $user->email,
            'role' => $member->role,
        ]]);
    }

    // -- Invitation accept ------------------------------------------

    public function acceptInvitation(Request $request, string $token)
    {
        $invitation = WorkspaceInvitation::where('token', $token)->first();
        if ($invitation === null) {
            return response()->json([
                'error' => 'not_found',
                'message' => 'Invitation not found.',
            ], 404);
        }

        $user = $request->user();

        // The email must match the authenticated user's email —
        // an invitation for someone else can never be accepted by
        // the wrong account (403, and the invitation is not burned).
        if (strtolower(trim($user->email)) !== strtolower(trim($invitation->email))) {
            return response()->json([
                'error' => 'forbidden',
                'message' => 'This invitation was sent to a different email address.',
            ], 403);
        }

        if ($invitation->isAccepted()) {
            return response()->json([
                'error' => 'validation_error',
                'message' => 'This invitation has already been accepted.',
            ], 422);
        }

        if ($invitation->isExpired()) {
            return response()->json([
                'error' => 'validation_error',
                'message' => 'This invitation has expired.',
            ], 422);
        }

        $workspace = $invitation->workspace;
        if ($workspace === null) {
            return response()->json([
                'error' => 'not_found',
                'message' => 'The workspace for this invitation no longer exists.',
            ], 404);
        }

        if ($workspace->members()->where('user_id', $user->id)->exists()) {
            return response()->json([
                'error' => 'validation_error',
                'message' => 'You are already a member of this workspace.',
            ], 422);
        }

        WorkspaceMember::create([
            'workspace_id' => $workspace->id,
            'user_id' => $user->id,
            'role' => $invitation->role,
        ]);
        $invitation->update(['accepted_at' => now()]);

        return response()->json([
            'workspace' => $workspace->fresh()->toUserArray($user),
            'role' => $invitation->role,
        ]);
    }
}
