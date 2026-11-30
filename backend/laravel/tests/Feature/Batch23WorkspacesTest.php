<?php

namespace Tests\Feature;

use App\Models\Project;
use App\Models\User;
use App\Models\Workspace;
use App\Models\WorkspaceInvitation;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

/**
 * Batch 23 (2026-11-30): team workspaces.
 *
 * - Every user gets a personal workspace on demand; existing
 *   single-user behaviour is unchanged (projects with no
 *   workspace_id belong to the owner's personal workspace).
 * - Invite -> accept is the ONLY path to membership, even for a
 *   registered email: an invitation alone grants nothing.
 * - Roles are enforced server-side: viewer = read-only, editor =
 *   create/edit but no member management or workspace delete,
 *   owner = everything. Non-members get 403, never data.
 * - Workspace delete is refused (422) for a personal workspace
 *   or a workspace that still has projects.
 */
class Batch23WorkspacesTest extends TestCase
{
    use RefreshDatabase;

    private function user(string $email): User
    {
        return User::factory()->create(['email' => $email]);
    }

    private function as(User $user): static
    {
        return $this->actingAs($user, 'sanctum');
    }

    private function createWorkspace(User $owner, string $name = 'Team Alpha'): array
    {
        $response = $this->as($owner)->postJson('/api/v1/workspaces', ['name' => $name]);
        $response->assertStatus(201);

        return $response->json('workspace');
    }

    private function invite(User $owner, int $workspaceId, string $email, string $role = 'editor'): array
    {
        $response = $this->as($owner)->postJson(
            "/api/v1/workspaces/{$workspaceId}/members",
            ['email' => $email, 'role' => $role]
        );
        $response->assertStatus(201);

        return $response->json('invitation');
    }

    private function createProject(User $user, array $overrides = []): array
    {
        $response = $this->as($user)->postJson('/api/v1/projects', array_merge([
            'title' => 'Shared project',
        ], $overrides));
        $response->assertStatus(201);

        return $response->json('project');
    }

    private function createJob(User $user, int $projectId): array
    {
        $response = $this->as($user)->postJson('/api/v1/jobs', [
            'platform' => 'tiktok',
            'aspect_ratio' => '9:16',
            'clip_count' => 1,
            'duration_mode' => 'exact',
            'duration_seconds' => 30,
            'project_id' => $projectId,
            'source_url' => 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        ]);
        $response->assertStatus(201);

        return $response->json('job');
    }

    // -- Personal workspace + create/list ----------------------------

    public function test_personal_workspace_exists_on_first_list(): void
    {
        $user = $this->user('owner@example.com');

        $response = $this->as($user)->getJson('/api/v1/workspaces');
        $response->assertOk();
        $workspaces = $response->json('workspaces');

        $this->assertCount(1, $workspaces);
        $this->assertTrue($workspaces[0]['is_personal']);
        $this->assertSame('owner', $workspaces[0]['role']);
        $this->assertSame($user->id, $workspaces[0]['owner_id']);

        // Second list does not create a second personal workspace.
        $again = $this->as($user)->getJson('/api/v1/workspaces');
        $this->assertCount(1, $again->json('workspaces'));
    }

    public function test_create_and_list_workspace_creator_is_owner(): void
    {
        $owner = $this->user('owner@example.com');
        $workspace = $this->createWorkspace($owner);

        $this->assertSame('Team Alpha', $workspace['name']);
        $this->assertSame('owner', $workspace['role']);
        $this->assertFalse($workspace['is_personal']);

        $list = $this->as($owner)->getJson('/api/v1/workspaces')->json('workspaces');
        $this->assertCount(2, $list); // personal + team
        $this->assertSame('Team Alpha', $list[1]['name']);
    }

    public function test_non_member_gets_403_everywhere(): void
    {
        $owner = $this->user('owner@example.com');
        $outsider = $this->user('outsider@example.com');
        $workspace = $this->createWorkspace($owner);

        $this->as($outsider)->getJson("/api/v1/workspaces/{$workspace['id']}")->assertForbidden();
        $this->as($outsider)->getJson("/api/v1/workspaces/{$workspace['id']}/members")->assertForbidden();
        $this->as($outsider)->patchJson("/api/v1/workspaces/{$workspace['id']}", ['name' => 'Hijack'])
            ->assertForbidden();
        $this->as($outsider)->deleteJson("/api/v1/workspaces/{$workspace['id']}")->assertForbidden();
        $this->as($outsider)->postJson("/api/v1/workspaces/{$workspace['id']}/members", [
            'email' => 'x@example.com', 'role' => 'viewer',
        ])->assertForbidden();
    }

    public function test_rename_owner_only(): void
    {
        $owner = $this->user('owner@example.com');
        $teammate = $this->user('mate@example.com');
        $workspace = $this->createWorkspace($owner);
        $invitation = $this->invite($owner, $workspace['id'], 'mate@example.com', 'editor');
        $this->as($teammate)->postJson("/api/v1/invitations/{$invitation['token']}/accept")->assertOk();

        $this->as($teammate)->patchJson("/api/v1/workspaces/{$workspace['id']}", ['name' => 'Nope'])
            ->assertForbidden();
        $response = $this->as($owner)->patchJson("/api/v1/workspaces/{$workspace['id']}", ['name' => 'Team Beta']);
        $response->assertOk();
        $this->assertSame('Team Beta', $response->json('workspace.name'));
    }

    // -- Invite + accept ---------------------------------------------

    public function test_invite_then_accept_flow(): void
    {
        $owner = $this->user('owner@example.com');
        $teammate = $this->user('mate@example.com');
        $workspace = $this->createWorkspace($owner);

        $invitation = $this->invite($owner, $workspace['id'], 'mate@example.com', 'editor');
        $this->assertNotEmpty($invitation['token']);
        $this->assertSame('editor', $invitation['role']);
        $this->assertNull($invitation['accepted_at']);

        // Invitation alone grants NOTHING — the registered teammate
        // is still a non-member until they accept.
        $this->as($teammate)->getJson("/api/v1/workspaces/{$workspace['id']}")->assertForbidden();

        $response = $this->as($teammate)->postJson("/api/v1/invitations/{$invitation['token']}/accept");
        $response->assertOk();
        $this->assertSame('editor', $response->json('role'));
        $this->assertSame($workspace['id'], $response->json('workspace.id'));

        $this->assertSame('editor', $this->as($teammate)
            ->getJson("/api/v1/workspaces/{$workspace['id']}")->json('workspace.role'));

        $members = $this->as($owner)->getJson("/api/v1/workspaces/{$workspace['id']}/members")
            ->json('members');
        $this->assertCount(2, $members);
        $this->assertSame('mate@example.com', $members[1]['email']);
        $this->assertSame('editor', $members[1]['role']);
    }

    public function test_accept_wrong_email_is_403(): void
    {
        $owner = $this->user('owner@example.com');
        $teammate = $this->user('mate@example.com');
        $stranger = $this->user('stranger@example.com');
        $workspace = $this->createWorkspace($owner);
        $invitation = $this->invite($owner, $workspace['id'], 'mate@example.com', 'viewer');

        $this->as($stranger)->postJson("/api/v1/invitations/{$invitation['token']}/accept")
            ->assertForbidden();

        // The invitation is NOT burned by the wrong attempt.
        $this->as($teammate)->postJson("/api/v1/invitations/{$invitation['token']}/accept")->assertOk();
    }

    public function test_accept_expired_invitation_is_422(): void
    {
        $owner = $this->user('owner@example.com');
        $teammate = $this->user('mate@example.com');
        $workspace = $this->createWorkspace($owner);
        $invitation = $this->invite($owner, $workspace['id'], 'mate@example.com', 'viewer');

        WorkspaceInvitation::find($invitation['id'])->update(['expires_at' => now()->subDay()]);

        $this->as($teammate)->postJson("/api/v1/invitations/{$invitation['token']}/accept")
            ->assertStatus(422);
    }

    public function test_double_accept_is_422(): void
    {
        $owner = $this->user('owner@example.com');
        $teammate = $this->user('mate@example.com');
        $workspace = $this->createWorkspace($owner);
        $invitation = $this->invite($owner, $workspace['id'], 'mate@example.com', 'viewer');

        $this->as($teammate)->postJson("/api/v1/invitations/{$invitation['token']}/accept")->assertOk();
        $this->as($teammate)->postJson("/api/v1/invitations/{$invitation['token']}/accept")
            ->assertStatus(422);
    }

    public function test_invite_validations(): void
    {
        $owner = $this->user('owner@example.com');
        $workspace = $this->createWorkspace($owner);

        // 'owner' can never be granted by invite.
        $this->as($owner)->postJson("/api/v1/workspaces/{$workspace['id']}/members", [
            'email' => 'mate@example.com', 'role' => 'owner',
        ])->assertStatus(422);

        $this->invite($owner, $workspace['id'], 'mate@example.com', 'viewer');
        // A second pending invite for the same email is refused.
        $this->as($owner)->postJson("/api/v1/workspaces/{$workspace['id']}/members", [
            'email' => 'mate@example.com', 'role' => 'viewer',
        ])->assertStatus(422);

        // Unknown token is a 404, never a leak.
        $this->as($owner)->postJson('/api/v1/invitations/no-such-token/accept')->assertNotFound();
    }

    // -- Role enforcement --------------------------------------------

    public function test_viewer_is_read_only(): void
    {
        $owner = $this->user('owner@example.com');
        $viewer = $this->user('viewer@example.com');
        $workspace = $this->createWorkspace($owner);
        $invitation = $this->invite($owner, $workspace['id'], 'viewer@example.com', 'viewer');
        $this->as($viewer)->postJson("/api/v1/invitations/{$invitation['token']}/accept")->assertOk();

        $project = $this->createProject($owner, ['workspace_id' => $workspace['id']]);

        // Viewer CAN read the shared project...
        $this->as($viewer)->getJson("/api/v1/projects/{$project['id']}")->assertOk();
        // ...but cannot create, update or delete in it.
        $this->as($viewer)->postJson('/api/v1/projects', [
            'title' => 'Viewer project', 'workspace_id' => $workspace['id'],
        ])->assertForbidden();
        $this->as($viewer)->patchJson("/api/v1/projects/{$project['id']}", ['title' => 'Nope'])
            ->assertForbidden();
        $this->as($viewer)->deleteJson("/api/v1/projects/{$project['id']}")->assertForbidden();
        $this->as($viewer)->postJson('/api/v1/jobs', [
            'platform' => 'tiktok', 'aspect_ratio' => '9:16', 'clip_count' => 1,
            'duration_mode' => 'exact', 'duration_seconds' => 30,
            'project_id' => $project['id'],
            'source_url' => 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        ])->assertForbidden();
    }

    public function test_editor_can_create_but_cannot_manage_members(): void
    {
        $owner = $this->user('owner@example.com');
        $editor = $this->user('editor@example.com');
        $workspace = $this->createWorkspace($owner);
        $invitation = $this->invite($owner, $workspace['id'], 'editor@example.com', 'editor');
        $this->as($editor)->postJson("/api/v1/invitations/{$invitation['token']}/accept")->assertOk();

        $project = $this->createProject($editor, ['workspace_id' => $workspace['id']]);
        $this->assertSame($workspace['id'], $project['workspace']['id']);
        $this->assertSame('editor', $project['workspace']['role']);

        $this->as($editor)->patchJson("/api/v1/projects/{$project['id']}", ['title' => 'Renamed'])
            ->assertOk();

        // No member management, no workspace delete for editors.
        $this->as($editor)->postJson("/api/v1/workspaces/{$workspace['id']}/members", [
            'email' => 'x@example.com', 'role' => 'viewer',
        ])->assertForbidden();
        $this->as($editor)->patchJson(
            "/api/v1/workspaces/{$workspace['id']}/members/{$owner->id}", ['role' => 'viewer']
        )->assertForbidden();
        $this->as($editor)->deleteJson("/api/v1/workspaces/{$workspace['id']}/members/{$owner->id}")
            ->assertForbidden();
        $this->as($editor)->deleteJson("/api/v1/workspaces/{$workspace['id']}")->assertForbidden();
    }

    public function test_owner_can_change_role_and_remove_member(): void
    {
        $owner = $this->user('owner@example.com');
        $member = $this->user('member@example.com');
        $workspace = $this->createWorkspace($owner);
        $invitation = $this->invite($owner, $workspace['id'], 'member@example.com', 'viewer');
        $this->as($member)->postJson("/api/v1/invitations/{$invitation['token']}/accept")->assertOk();

        $response = $this->as($owner)->patchJson(
            "/api/v1/workspaces/{$workspace['id']}/members/{$member->id}", ['role' => 'editor']
        );
        $response->assertOk();
        $this->assertSame('editor', $response->json('member.role'));

        // Owner cannot remove (or demote) themselves.
        $this->as($owner)->deleteJson("/api/v1/workspaces/{$workspace['id']}/members/{$owner->id}")
            ->assertStatus(422);
        $this->as($owner)->patchJson(
            "/api/v1/workspaces/{$workspace['id']}/members/{$owner->id}", ['role' => 'viewer']
        )->assertStatus(422);

        $this->as($owner)->deleteJson("/api/v1/workspaces/{$workspace['id']}/members/{$member->id}")
            ->assertOk();
        $this->as($member)->getJson("/api/v1/workspaces/{$workspace['id']}")->assertForbidden();
    }

    // -- Project scoping ----------------------------------------------

    public function test_project_scoping_shared_and_private(): void
    {
        $owner = $this->user('owner@example.com');
        $member = $this->user('member@example.com');
        $outsider = $this->user('outsider@example.com');
        $workspace = $this->createWorkspace($owner);
        $invitation = $this->invite($owner, $workspace['id'], 'member@example.com', 'editor');
        $this->as($member)->postJson("/api/v1/invitations/{$invitation['token']}/accept")->assertOk();

        $shared = $this->createProject($owner, ['workspace_id' => $workspace['id']]);
        $private = $this->createProject($owner, ['title' => 'Private project']);

        // Member sees the shared project (with workspace + role)...
        $memberList = $this->as($member)->getJson('/api/v1/projects')->json('data');
        $memberIds = array_column($memberList, 'id');
        $this->assertContains($shared['id'], $memberIds);
        $this->assertNotContains($private['id'], $memberIds);
        $sharedRow = collect($memberList)->firstWhere('id', $shared['id']);
        $this->assertSame($workspace['id'], $sharedRow['workspace']['id']);
        $this->assertSame('editor', $sharedRow['workspace']['role']);

        // ...and can open it, but the private one 403s.
        $this->as($member)->getJson("/api/v1/projects/{$shared['id']}")->assertOk();
        $this->as($member)->getJson("/api/v1/projects/{$private['id']}")->assertForbidden();
        $this->as($outsider)->getJson("/api/v1/projects/{$shared['id']}")->assertForbidden();

        // The owner's own list carries the personal workspace on the
        // project created without workspace_id.
        $ownerList = $this->as($owner)->getJson('/api/v1/projects')->json('data');
        $privateRow = collect($ownerList)->firstWhere('id', $private['id']);
        $this->assertTrue($privateRow['workspace']['is_personal']);
        $this->assertSame('owner', $privateRow['workspace']['role']);
    }

    public function test_project_create_workspace_id_validated(): void
    {
        $owner = $this->user('owner@example.com');
        $stranger = $this->user('stranger@example.com');
        $workspace = $this->createWorkspace($owner);

        // A workspace the user is not a member of -> 422.
        $this->as($stranger)->postJson('/api/v1/projects', [
            'title' => 'Sneaky', 'workspace_id' => $workspace['id'],
        ])->assertStatus(422);

        // Unknown workspace -> 422 (exists rule).
        $this->as($owner)->postJson('/api/v1/projects', [
            'title' => 'Ghost', 'workspace_id' => 999999,
        ])->assertStatus(422);
    }

    public function test_job_scoping_via_shared_project(): void
    {
        $owner = $this->user('owner@example.com');
        $member = $this->user('member@example.com');
        $outsider = $this->user('outsider@example.com');
        $workspace = $this->createWorkspace($owner);
        $invitation = $this->invite($owner, $workspace['id'], 'member@example.com', 'editor');
        $this->as($member)->postJson("/api/v1/invitations/{$invitation['token']}/accept")->assertOk();

        $shared = $this->createProject($owner, ['workspace_id' => $workspace['id']]);
        $job = $this->createJob($owner, $shared['id']);

        // Editor member can see the job (via its project) and list it.
        $this->as($member)->getJson("/api/v1/jobs/{$job['id']}")->assertOk();
        $memberJobs = $this->as($member)->getJson('/api/v1/jobs')->json('data');
        $this->assertContains($job['id'], array_column($memberJobs, 'id'));

        // Outsider 403s on show, and never sees it in the list.
        $this->as($outsider)->getJson("/api/v1/jobs/{$job['id']}")->assertForbidden();
        $outsiderJobs = $this->as($outsider)->getJson('/api/v1/jobs')->json('data');
        $this->assertNotContains($job['id'], array_column($outsiderJobs, 'id'));

        // A member editor can also create a job in the shared project.
        $this->createJob($member, $shared['id']);
    }

    public function test_single_user_behaviour_unchanged(): void
    {
        $user = $this->user('solo@example.com');
        $other = $this->user('other@example.com');

        $project = $this->createProject($user);
        $job = $this->createJob($user, $project['id']);

        // Own project + job work exactly as before.
        $this->as($user)->getJson("/api/v1/projects/{$project['id']}")->assertOk();
        $this->as($user)->getJson("/api/v1/jobs/{$job['id']}")->assertOk();
        $this->as($user)->patchJson("/api/v1/projects/{$project['id']}", ['title' => 'New title'])
            ->assertOk();

        // Another user still cannot touch them.
        $this->as($other)->getJson("/api/v1/projects/{$project['id']}")->assertForbidden();
        $this->as($other)->getJson("/api/v1/jobs/{$job['id']}")->assertForbidden();
        $this->as($other)->deleteJson("/api/v1/projects/{$project['id']}")->assertForbidden();
    }

    // -- Delete guards -------------------------------------------------

    public function test_delete_personal_workspace_is_422(): void
    {
        $user = $this->user('owner@example.com');
        $list = $this->as($user)->getJson('/api/v1/workspaces')->json('workspaces');
        $personalId = $list[0]['id'];

        $this->as($user)->deleteJson("/api/v1/workspaces/{$personalId}")->assertStatus(422);
        $this->assertNotNull(Workspace::find($personalId));
    }

    public function test_delete_non_empty_workspace_is_422(): void
    {
        $owner = $this->user('owner@example.com');
        $workspace = $this->createWorkspace($owner);
        $project = $this->createProject($owner, ['workspace_id' => $workspace['id']]);

        $this->as($owner)->deleteJson("/api/v1/workspaces/{$workspace['id']}")->assertStatus(422);
        $this->assertNotNull(Workspace::find($workspace['id']));

        // Once the project is gone, the workspace deletes cleanly.
        $this->as($owner)->deleteJson("/api/v1/projects/{$project['id']}")->assertOk();
        $this->as($owner)->deleteJson("/api/v1/workspaces/{$workspace['id']}")->assertOk();
        $this->assertNull(Workspace::find($workspace['id']));
    }
}
