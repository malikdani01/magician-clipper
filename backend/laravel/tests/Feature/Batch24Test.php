<?php

namespace Tests\Feature;

use App\Models\Clip;
use App\Models\ClipShareLink;
use App\Models\ProcessingJob;
use App\Models\Project;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Storage;
use Tests\TestCase;

/**
 * Batch 24 (2026-12-01): Reliability + YouTube fix.
 *
 * - Auto-retry: a transient failure re-queues the job ONCE after a
 *   delay, with the original error kept in failure_history; a second
 *   auto-retry is refused; the queued listing never hands out a job
 *   inside its retry delay; a manual admin retry still works after
 *   the auto-retry is exhausted and keeps the history.
 * - Worker config: the Muse worker-config endpoint returns the
 *   platform worker settings (defaults 1 / 300s / 7d) and reflects
 *   saved values; out-of-range values are rejected server-side.
 * - Share links: signed, expiring, revocable, scoped to one clip —
 *   the public serve needs no login, answers 410 when expired or
 *   revoked, 404 for unknown/tampered tokens, and never leaks
 *   another clip.
 */
class Batch24Test extends TestCase
{
    use RefreshDatabase;

    private const MUSE_KEY = 'test-muse-key-1234567890abcdef';

    protected function setUp(): void
    {
        parent::setUp();
        config(['app.muse_job_api_key' => self::MUSE_KEY]);
        Storage::fake('local');
    }

    private function museHeaders(): array
    {
        return ['X-Muse-Api-Key' => self::MUSE_KEY];
    }

    private function makeJob(User $user, string $state, array $overrides = []): ProcessingJob
    {
        $project = Project::create([
            'user_id' => $user->id,
            'title' => 'batch 24 test',
            'status' => Project::STATUS_PROCESSING,
        ]);

        return ProcessingJob::create(array_merge([
            'project_id' => $project->id,
            'user_id' => $user->id,
            'state' => $state,
        ], $overrides));
    }

    private function makeClip(User $user, string $status, ?string $outputPath, bool $withFile = false): Clip
    {
        $project = Project::create([
            'user_id' => $user->id,
            'title' => 'batch 24 clip test',
            'status' => Project::STATUS_PROCESSING,
        ]);
        $job = ProcessingJob::create([
            'project_id' => $project->id,
            'user_id' => $user->id,
            'state' => ProcessingJob::STATE_COMPLETED,
        ]);

        if ($withFile && $outputPath !== null) {
            Storage::disk('local')->put($outputPath, 'fake-mp4-bytes');
        }

        return Clip::create([
            'project_id' => $project->id,
            'job_id' => $job->id,
            'title' => 'Clip 1',
            'start_seconds' => 0,
            'end_seconds' => 20,
            'duration_seconds' => 20,
            'status' => $status,
            'output_path' => $outputPath,
        ]);
    }

    // --- Auto-retry ---------------------------------------------------

    public function test_auto_retry_requeues_an_inflight_job_once_with_delay_and_history(): void
    {
        $user = User::factory()->create();
        $job = $this->makeJob($user, ProcessingJob::STATE_RENDERING);

        $response = $this->withHeaders($this->museHeaders())
            ->postJson("/api/v1/muse/jobs/{$job->id}/auto-retry", [
                'error_reason' => 'HTTP 503 Service Unavailable from source host',
            ]);

        $response->assertStatus(200);
        $fresh = $job->fresh();
        $this->assertSame(ProcessingJob::STATE_QUEUED, $fresh->state);
        $this->assertSame(1, $fresh->retry_count);
        $this->assertNotNull($fresh->retry_after_at);
        // The delay is the platform default (300s), within a minute of it.
        $delay = $fresh->retry_after_at->diffInSeconds(now(), true);
        $this->assertGreaterThanOrEqual(240, $delay);
        $this->assertLessThanOrEqual(300, $delay);
        $this->assertCount(1, $fresh->failure_history);
        $this->assertSame('transient_retry', $fresh->failure_history[0]['code']);
        $this->assertTrue($fresh->failure_history[0]['auto_retry']);
        $this->assertStringContainsString('HTTP 503', $fresh->failure_history[0]['message']);
        $this->assertStringStartsWith('Auto-retry 1/1 after transient error', $fresh->note);
        // The worker-facing payload carries the retry bookkeeping.
        $this->assertSame(1, $response->json('job.retry_count'));
        $this->assertCount(1, $response->json('job.failure_history'));
    }

    public function test_auto_retry_refuses_a_second_retry(): void
    {
        $user = User::factory()->create();
        $job = $this->makeJob($user, ProcessingJob::STATE_RENDERING, ['retry_count' => 1]);

        $this->withHeaders($this->museHeaders())
            ->postJson("/api/v1/muse/jobs/{$job->id}/auto-retry", [
                'error_reason' => 'HTTP 503 again',
            ])
            ->assertStatus(422)
            ->assertJsonPath('message', 'Auto-retry limit reached for this job.');

        $this->assertSame(ProcessingJob::STATE_RENDERING, $job->fresh()->state);
        $this->assertSame(1, $job->fresh()->retry_count);
    }

    public function test_auto_retry_refuses_terminal_and_cancelling_jobs(): void
    {
        $user = User::factory()->create();
        $done = $this->makeJob($user, ProcessingJob::STATE_COMPLETED);
        $cancelled = $this->makeJob($user, ProcessingJob::STATE_CANCELLED);

        foreach ([$done, $cancelled] as $job) {
            $this->withHeaders($this->museHeaders())
                ->postJson("/api/v1/muse/jobs/{$job->id}/auto-retry", [
                    'error_reason' => 'HTTP 503',
                ])
                ->assertStatus(422);
        }
    }

    public function test_queued_listing_excludes_a_job_inside_its_retry_delay(): void
    {
        $user = User::factory()->create();
        $job = $this->makeJob($user, ProcessingJob::STATE_RENDERING);

        $this->withHeaders($this->museHeaders())
            ->postJson("/api/v1/muse/jobs/{$job->id}/auto-retry", [
                'error_reason' => 'Connection reset by peer',
            ])
            ->assertStatus(200);

        // Inside the delay: the queued listing must not hand it out.
        $listed = $this->withHeaders($this->museHeaders())
            ->getJson('/api/v1/muse/jobs?status=queued')
            ->assertStatus(200)
            ->json('data');
        $this->assertNotContains($job->id, array_column($listed, 'id'));

        // After the delay passes, it is claimable again.
        $job->fresh()->update(['retry_after_at' => now()->subMinute()]);
        $listed = $this->withHeaders($this->museHeaders())
            ->getJson('/api/v1/muse/jobs?status=queued')
            ->assertStatus(200)
            ->json('data');
        $this->assertContains($job->id, array_column($listed, 'id'));
    }

    public function test_manual_admin_retry_still_works_after_auto_retry_and_keeps_history(): void
    {
        $user = User::factory()->create();
        $admin = User::factory()->create(['role' => 'admin']);
        $job = $this->makeJob($user, ProcessingJob::STATE_RENDERING);

        // First transient failure: auto-retried once.
        $this->withHeaders($this->museHeaders())
            ->postJson("/api/v1/muse/jobs/{$job->id}/auto-retry", [
                'error_reason' => 'HTTP 503 Service Unavailable',
            ])
            ->assertStatus(200);

        // Second attempt fails again — this time it stays failed.
        $job->fresh()->update(['retry_after_at' => now()->subMinute()]);
        $this->withHeaders($this->museHeaders())
            ->patchJson("/api/v1/muse/jobs/{$job->id}/status", [
                'status' => 'Processing',
            ])
            ->assertStatus(200);
        $this->withHeaders($this->museHeaders())
            ->patchJson("/api/v1/muse/jobs/{$job->id}/status", [
                'status' => 'Failed',
                'error_reason' => 'HTTP 503 Service Unavailable again',
            ])
            ->assertStatus(200);

        $failed = $job->fresh();
        $this->assertSame(ProcessingJob::STATE_FAILED, $failed->state);
        $this->assertCount(2, $failed->failure_history);

        // Manual admin retry: re-queues, and the history survives it.
        $this->actingAs($admin, 'sanctum')
            ->postJson("/api/v1/admin/jobs/{$job->id}/retry")
            ->assertStatus(200);

        $retried = $job->fresh();
        $this->assertSame(ProcessingJob::STATE_QUEUED, $retried->state);
        $this->assertCount(2, $retried->failure_history);
        $this->assertTrue($retried->failure_history[0]['auto_retry']);
        $this->assertFalse($retried->failure_history[1]['auto_retry']);
    }

    // --- Worker config -------------------------------------------------

    public function test_worker_config_returns_defaults(): void
    {
        $this->withHeaders($this->museHeaders())
            ->getJson('/api/v1/muse/worker-config')
            ->assertStatus(200)
            ->assertJson([
                'concurrency' => 1,
                'auto_retry_delay_seconds' => 300,
                'share_link_default_expiry_days' => 7,
            ]);
    }

    public function test_worker_config_reflects_saved_platform_settings(): void
    {
        $admin = User::factory()->create(['role' => 'admin']);
        $this->actingAs($admin, 'sanctum')
            ->patchJson('/api/v1/admin/platform-settings', [
                'worker' => ['worker_concurrency' => 2],
            ])
            ->assertStatus(200);

        $this->withHeaders($this->museHeaders())
            ->getJson('/api/v1/muse/worker-config')
            ->assertStatus(200)
            ->assertJsonPath('concurrency', 2);
    }

    public function test_platform_settings_reject_out_of_range_worker_values(): void
    {
        $admin = User::factory()->create(['role' => 'admin']);

        $this->actingAs($admin, 'sanctum')
            ->patchJson('/api/v1/admin/platform-settings', [
                'worker' => ['worker_concurrency' => 0],
            ])
            ->assertStatus(422);
        $this->actingAs($admin, 'sanctum')
            ->patchJson('/api/v1/admin/platform-settings', [
                'worker' => ['worker_concurrency' => 5],
            ])
            ->assertStatus(422);
        $this->actingAs($admin, 'sanctum')
            ->patchJson('/api/v1/admin/platform-settings', [
                'worker' => ['share_link_default_expiry_days' => 31],
            ])
            ->assertStatus(422);
        $this->actingAs($admin, 'sanctum')
            ->patchJson('/api/v1/admin/platform-settings', [
                'worker' => ['auto_retry_delay_seconds' => 30],
            ])
            ->assertStatus(422);
    }

    // --- Share links ---------------------------------------------------

    public function test_share_link_create_returns_url_once_and_serves_without_auth(): void
    {
        $user = User::factory()->create();
        $clip = $this->makeClip($user, 'ready', 'clips/1/clip_01.mp4', true);

        $response = $this->actingAs($user, 'sanctum')
            ->postJson("/api/v1/clips/{$clip->id}/share-links", [
                'expires_in_days' => 7,
            ])
            ->assertStatus(201);

        $url = $response->json('share_link.url');
        $this->assertNotEmpty($url);
        $this->assertStringContainsString('/api/v1/s/v1.', $url);
        $this->assertNotNull($response->json('share_link.expires_at'));

        // No auth at all: the link serves the clip file inline.
        $served = $this->get($url);
        $served->assertStatus(200);
        $this->assertSame('fake-mp4-bytes', $served->streamedContent());
        $this->assertStringContainsString('inline', $served->headers->get('Content-Disposition'));

        // ?download=1 forces a download instead.
        $this->get($url.'?download=1')
            ->assertStatus(200)
            ->assertHeader('Content-Disposition', 'attachment; filename=clip_01.mp4');
    }

    public function test_share_link_requires_a_ready_clip_with_a_file(): void
    {
        $user = User::factory()->create();

        $processing = $this->makeClip($user, 'processing', 'clips/1/clip_01.mp4', true);
        $this->actingAs($user, 'sanctum')
            ->postJson("/api/v1/clips/{$processing->id}/share-links")
            ->assertStatus(422)
            ->assertJsonPath('error', 'clip_not_ready');

        $gone = $this->makeClip($user, 'ready', 'clips/1/clip_02.mp4');
        $this->actingAs($user, 'sanctum')
            ->postJson("/api/v1/clips/{$gone->id}/share-links")
            ->assertStatus(422)
            ->assertJsonPath('error', 'clip_file_missing');
    }

    public function test_share_link_is_scoped_to_one_clip(): void
    {
        $user = User::factory()->create();
        $clipA = $this->makeClip($user, 'ready', 'clips/1/clip_a.mp4', true);
        Storage::disk('local')->put('clips/1/clip_b.mp4', 'clip-b-bytes');
        $clipB = $this->makeClip($user, 'ready', 'clips/1/clip_b.mp4', true);

        $urlA = $this->actingAs($user, 'sanctum')
            ->postJson("/api/v1/clips/{$clipA->id}/share-links")
            ->assertStatus(201)
            ->json('share_link.url');

        // The link serves clip A — and only clip A.
        $this->assertSame('fake-mp4-bytes', $this->get($urlA)->streamedContent());

        // Tamper the clip id inside the token: the signature no
        // longer matches, so it is a 404, never clip B.
        $token = substr($urlA, strrpos($urlA, '/s/') + 3);
        $parts = explode('.', $token);
        $parts[1] = (string) $clipB->id;
        $this->get('/api/v1/s/'.implode('.', $parts))->assertStatus(404);

        // Clip B's own link list does not contain A's link.
        $this->actingAs($user, 'sanctum')
            ->getJson("/api/v1/clips/{$clipB->id}/share-links")
            ->assertStatus(200)
            ->assertJsonPath('share_links', []);
    }

    public function test_share_link_expired_answers_410(): void
    {
        $user = User::factory()->create();
        $clip = $this->makeClip($user, 'ready', 'clips/1/clip_01.mp4', true);

        $url = $this->actingAs($user, 'sanctum')
            ->postJson("/api/v1/clips/{$clip->id}/share-links")
            ->assertStatus(201)
            ->json('share_link.url');

        ClipShareLink::query()->update(['expires_at' => now()->subDay()]);

        $this->get($url)
            ->assertStatus(410)
            ->assertJsonPath('error', 'gone');
    }

    public function test_share_link_revoked_answers_410(): void
    {
        $user = User::factory()->create();
        $clip = $this->makeClip($user, 'ready', 'clips/1/clip_01.mp4', true);

        $created = $this->actingAs($user, 'sanctum')
            ->postJson("/api/v1/clips/{$clip->id}/share-links")
            ->assertStatus(201);
        $url = $created->json('share_link.url');
        $linkId = $created->json('share_link.id');

        $this->actingAs($user, 'sanctum')
            ->deleteJson("/api/v1/clips/{$clip->id}/share-links/{$linkId}")
            ->assertStatus(200)
            ->assertJsonPath('share_link.revoked_at', fn ($v) => $v !== null);

        $this->get($url)
            ->assertStatus(410)
            ->assertJsonPath('message', 'This share link was revoked.');
    }

    public function test_share_link_create_forbidden_for_another_user(): void
    {
        $owner = User::factory()->create();
        $other = User::factory()->create();
        $clip = $this->makeClip($owner, 'ready', 'clips/1/clip_01.mp4', true);

        $this->actingAs($other, 'sanctum')
            ->postJson("/api/v1/clips/{$clip->id}/share-links")
            ->assertStatus(404);
    }

    public function test_share_link_unknown_token_is_404(): void
    {
        $this->get('/api/v1/s/v1.999.9999999999.deadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef')
            ->assertStatus(404)
            ->assertJsonPath('error', 'not_found');
    }

    public function test_admin_can_revoke_any_share_link(): void
    {
        $owner = User::factory()->create();
        $admin = User::factory()->create(['role' => 'admin']);
        $clip = $this->makeClip($owner, 'ready', 'clips/1/clip_01.mp4', true);

        $created = $this->actingAs($owner, 'sanctum')
            ->postJson("/api/v1/clips/{$clip->id}/share-links")
            ->assertStatus(201);
        $url = $created->json('share_link.url');
        $linkId = $created->json('share_link.id');

        $this->actingAs($admin, 'sanctum')
            ->deleteJson("/api/v1/admin/clips/{$clip->id}/share-links/{$linkId}")
            ->assertStatus(200);

        $this->get($url)->assertStatus(410);
    }

    public function test_share_link_list_never_returns_the_url(): void
    {
        $user = User::factory()->create();
        $clip = $this->makeClip($user, 'ready', 'clips/1/clip_01.mp4', true);

        $this->actingAs($user, 'sanctum')
            ->postJson("/api/v1/clips/{$clip->id}/share-links")
            ->assertStatus(201);

        $listed = $this->actingAs($user, 'sanctum')
            ->getJson("/api/v1/clips/{$clip->id}/share-links")
            ->assertStatus(200)
            ->json('share_links');

        $this->assertCount(1, $listed);
        $this->assertArrayNotHasKey('url', $listed[0]);
        $this->assertArrayHasKey('expires_at', $listed[0]);
    }
}
