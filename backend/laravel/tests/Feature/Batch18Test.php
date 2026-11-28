<?php

namespace Tests\Feature;

use App\Models\Clip;
use App\Models\ProcessingJob;
use App\Models\ScheduledPost;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Tests\TestCase;

/**
 * Batch 18 (2026-11-28): Workflow — Manual window picker, Series /
 * Parts, Posting calendar / queue (scheduling side ONLY, no
 * auto-posting). The backend carries the validation + storage; the
 * worker renders exactly the picked windows / parts (see
 * Batch18WorkflowTests in the worker suite).
 */
class Batch18Test extends TestCase
{
    use RefreshDatabase;

    private function createJob(User $user, array $overrides = []): array
    {
        $response = $this->actingAs($user, 'sanctum')->postJson('/api/v1/jobs', array_merge([
            'platform' => 'tiktok',
            'aspect_ratio' => '9:16',
            'clip_count' => 3,
            'duration_mode' => 'exact',
            'duration_seconds' => 30,
            'source_url' => 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        ], $overrides));
        $response->assertStatus(201);

        return $response->json('job');
    }

    private function createReadyClip(User $user, array $job, string $status = Clip::STATUS_READY): Clip
    {
        $jobRow = ProcessingJob::findOrFail($job['id']);

        return Clip::create([
            'project_id' => $jobRow->project_id,
            'job_id' => $jobRow->id,
            'title' => 'Clip 1',
            'start_seconds' => 0,
            'end_seconds' => 20,
            'duration_seconds' => 20,
            'aspect_ratio' => '9:16',
            'status' => $status,
        ]);
    }

    // -- Manual windows -------------------------------------------

    public function test_manual_windows_stored_in_given_order(): void
    {
        $user = User::factory()->create();
        $job = $this->createJob($user, [
            'clip_count' => 2,
            'manual_windows' => [
                ['start' => 30, 'end' => 45],
                ['start' => 2, 'end' => 12],
            ],
        ]);

        $stored = ProcessingJob::findOrFail($job['id'])->settings;
        // assertEquals, not assertSame: the JSON column normalises
        // 30.0 to 30 on storage — numerically identical, and the
        // worker + UI treat both as seconds either way.
        $this->assertEquals([
            ['start' => 30.0, 'end' => 45.0],
            ['start' => 2.0, 'end' => 12.0],
        ], $stored['manual_windows']);
    }

    public function test_manual_windows_absent_by_default(): void
    {
        $user = User::factory()->create();
        $job = $this->createJob($user);

        $stored = ProcessingJob::findOrFail($job['id'])->settings;
        $this->assertNull($stored['manual_windows']);
        $this->assertNull($stored['series_parts']);
    }

    public function test_manual_windows_overlapping_rejected(): void
    {
        $user = User::factory()->create();
        $response = $this->actingAs($user, 'sanctum')->postJson('/api/v1/jobs', [
            'platform' => 'tiktok',
            'aspect_ratio' => '9:16',
            'clip_count' => 3,
            'duration_mode' => 'exact',
            'duration_seconds' => 30,
            'source_url' => 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
            'manual_windows' => [
                ['start' => 0, 'end' => 20],
                ['start' => 15, 'end' => 30],
            ],
        ]);
        $response->assertStatus(422);
        $this->assertStringContainsString('overlap', $response->json('message'));
    }

    public function test_manual_windows_start_after_end_rejected(): void
    {
        $user = User::factory()->create();
        $response = $this->actingAs($user, 'sanctum')->postJson('/api/v1/jobs', [
            'platform' => 'tiktok',
            'aspect_ratio' => '9:16',
            'clip_count' => 3,
            'duration_mode' => 'exact',
            'duration_seconds' => 30,
            'source_url' => 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
            'manual_windows' => [['start' => 20, 'end' => 10]],
        ]);
        $response->assertStatus(422);
    }

    public function test_manual_windows_more_than_clip_count_rejected(): void
    {
        $user = User::factory()->create();
        $response = $this->actingAs($user, 'sanctum')->postJson('/api/v1/jobs', [
            'platform' => 'tiktok',
            'aspect_ratio' => '9:16',
            'clip_count' => 1,
            'duration_mode' => 'exact',
            'duration_seconds' => 30,
            'source_url' => 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
            'manual_windows' => [
                ['start' => 0, 'end' => 10],
                ['start' => 20, 'end' => 30],
            ],
        ]);
        $response->assertStatus(422);
    }

    public function test_manual_windows_longer_than_180s_rejected(): void
    {
        $user = User::factory()->create();
        $response = $this->actingAs($user, 'sanctum')->postJson('/api/v1/jobs', [
            'platform' => 'tiktok',
            'aspect_ratio' => '9:16',
            'clip_count' => 1,
            'duration_mode' => 'exact',
            'duration_seconds' => 30,
            'source_url' => 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
            'manual_windows' => [['start' => 0, 'end' => 200]],
        ]);
        $response->assertStatus(422);
    }

    // -- Series ---------------------------------------------------

    public function test_series_forces_clip_count_and_stores_title(): void
    {
        $user = User::factory()->create();
        $job = $this->createJob($user, [
            'clip_count' => 5,
            'series_parts' => 3,
            'series_title' => 'My Series',
        ]);

        $stored = ProcessingJob::findOrFail($job['id'])->settings;
        $this->assertSame(3, $stored['clip_count']);
        $this->assertSame(3, $stored['series_parts']);
        $this->assertSame('My Series', $stored['series_title']);
    }

    public function test_series_parts_out_of_range_rejected(): void
    {
        $user = User::factory()->create();
        foreach ([1, 11] as $parts) {
            $response = $this->actingAs($user, 'sanctum')->postJson('/api/v1/jobs', [
                'platform' => 'tiktok',
                'aspect_ratio' => '9:16',
                'clip_count' => 3,
                'duration_mode' => 'exact',
                'duration_seconds' => 30,
                'source_url' => 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
                'series_parts' => $parts,
            ]);
            $response->assertStatus(422);
        }
    }

    public function test_manual_and_series_together_rejected(): void
    {
        $user = User::factory()->create();
        $response = $this->actingAs($user, 'sanctum')->postJson('/api/v1/jobs', [
            'platform' => 'tiktok',
            'aspect_ratio' => '9:16',
            'clip_count' => 3,
            'duration_mode' => 'exact',
            'duration_seconds' => 30,
            'source_url' => 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
            'manual_windows' => [['start' => 0, 'end' => 10]],
            'series_parts' => 3,
        ]);
        $response->assertStatus(422);
        $this->assertStringContainsString('not both', $response->json('message'));
    }

    public function test_bulk_rejects_manual_and_series(): void
    {
        $user = User::factory()->create();
        $response = $this->actingAs($user, 'sanctum')->post('/api/v1/jobs', [
            'platform' => 'tiktok',
            'aspect_ratio' => '9:16',
            'clip_count' => 1,
            'duration_mode' => 'exact',
            'duration_seconds' => 30,
            'files' => [UploadedFile::fake()->create('video.mp4', 100, 'video/mp4')],
            'manual_windows' => [['start' => 0, 'end' => 10]],
        ]);
        $response->assertStatus(422);
        $this->assertStringContainsString('bulk', $response->json('message'));
    }

    // -- Posting schedule -----------------------------------------

    public function test_schedule_create_lists_and_upcoming(): void
    {
        $user = User::factory()->create();
        $job = $this->createJob($user);
        $clip = $this->createReadyClip($user, $job);

        $later = $this->actingAs($user, 'sanctum')->postJson('/api/v1/scheduled-posts', [
            'clip_id' => $clip->id,
            'platform' => 'tiktok',
            'scheduled_at' => now()->addDays(2)->toIso8601String(),
        ]);
        $later->assertStatus(201);

        $sooner = $this->actingAs($user, 'sanctum')->postJson('/api/v1/scheduled-posts', [
            'clip_id' => $clip->id,
            'platform' => 'instagram',
            'scheduled_at' => now()->addDay()->toIso8601String(),
        ]);
        $sooner->assertStatus(201);

        $list = $this->actingAs($user, 'sanctum')->getJson('/api/v1/scheduled-posts');
        $list->assertStatus(200);
        $this->assertCount(2, $list->json('scheduled_posts'));

        $upcoming = $this->actingAs($user, 'sanctum')->getJson('/api/v1/scheduled-posts?upcoming=1');
        $upcoming->assertStatus(200);
        $rows = $upcoming->json('scheduled_posts');
        $this->assertCount(1, $rows);
        $this->assertSame('instagram', $rows[0]['platform']);
        $this->assertSame('Clip 1', $rows[0]['clip_title']);
    }

    public function test_schedule_past_date_rejected(): void
    {
        $user = User::factory()->create();
        $job = $this->createJob($user);
        $clip = $this->createReadyClip($user, $job);

        $response = $this->actingAs($user, 'sanctum')->postJson('/api/v1/scheduled-posts', [
            'clip_id' => $clip->id,
            'platform' => 'tiktok',
            'scheduled_at' => now()->subHour()->toIso8601String(),
        ]);
        $response->assertStatus(422);
    }

    public function test_schedule_duplicate_clip_platform_rejected(): void
    {
        $user = User::factory()->create();
        $job = $this->createJob($user);
        $clip = $this->createReadyClip($user, $job);

        $this->actingAs($user, 'sanctum')->postJson('/api/v1/scheduled-posts', [
            'clip_id' => $clip->id,
            'platform' => 'tiktok',
            'scheduled_at' => now()->addDay()->toIso8601String(),
        ])->assertStatus(201);

        $response = $this->actingAs($user, 'sanctum')->postJson('/api/v1/scheduled-posts', [
            'clip_id' => $clip->id,
            'platform' => 'tiktok',
            'scheduled_at' => now()->addDays(2)->toIso8601String(),
        ]);
        $response->assertStatus(422);
        $this->assertStringContainsString('already scheduled', $response->json('message'));
    }

    public function test_schedule_other_users_clip_forbidden(): void
    {
        $owner = User::factory()->create();
        $other = User::factory()->create();
        $job = $this->createJob($owner);
        $clip = $this->createReadyClip($owner, $job);

        $response = $this->actingAs($other, 'sanctum')->postJson('/api/v1/scheduled-posts', [
            'clip_id' => $clip->id,
            'platform' => 'tiktok',
            'scheduled_at' => now()->addDay()->toIso8601String(),
        ]);
        $response->assertStatus(403);
    }

    public function test_schedule_non_ready_clip_rejected(): void
    {
        $user = User::factory()->create();
        $job = $this->createJob($user);
        $clip = $this->createReadyClip($user, $job, Clip::STATUS_PENDING);

        $response = $this->actingAs($user, 'sanctum')->postJson('/api/v1/scheduled-posts', [
            'clip_id' => $clip->id,
            'platform' => 'tiktok',
            'scheduled_at' => now()->addDay()->toIso8601String(),
        ]);
        $response->assertStatus(422);
        $this->assertStringContainsString('Ready clip', $response->json('message'));
    }

    public function test_schedule_reschedule_post_and_cancel(): void
    {
        $user = User::factory()->create();
        $job = $this->createJob($user);
        $clip = $this->createReadyClip($user, $job);

        $created = $this->actingAs($user, 'sanctum')->postJson('/api/v1/scheduled-posts', [
            'clip_id' => $clip->id,
            'platform' => 'tiktok',
            'scheduled_at' => now()->addDay()->toIso8601String(),
        ])->assertStatus(201);
        $id = $created->json('scheduled_post.id');

        $newTime = now()->addDays(3)->toIso8601String();
        $rescheduled = $this->actingAs($user, 'sanctum')->patchJson("/api/v1/scheduled-posts/{$id}", [
            'scheduled_at' => $newTime,
        ]);
        $rescheduled->assertStatus(200);
        $this->assertSame(ScheduledPost::STATUS_SCHEDULED, $rescheduled->json('scheduled_post.status'));
        $this->assertSame($id, $rescheduled->json('scheduled_post.id'));

        $posted = $this->actingAs($user, 'sanctum')->patchJson("/api/v1/scheduled-posts/{$id}", [
            'status' => 'posted',
        ]);
        $posted->assertStatus(200);
        $this->assertSame(ScheduledPost::STATUS_POSTED, $posted->json('scheduled_post.status'));

        // A posted row is history — it cannot change any more.
        $this->actingAs($user, 'sanctum')->patchJson("/api/v1/scheduled-posts/{$id}", [
            'status' => 'cancelled',
        ])->assertStatus(422);
    }

    public function test_schedule_cancel_and_past_reschedule_rejected(): void
    {
        $user = User::factory()->create();
        $job = $this->createJob($user);
        $clip = $this->createReadyClip($user, $job);

        $created = $this->actingAs($user, 'sanctum')->postJson('/api/v1/scheduled-posts', [
            'clip_id' => $clip->id,
            'platform' => 'tiktok',
            'scheduled_at' => now()->addDay()->toIso8601String(),
        ])->assertStatus(201);
        $id = $created->json('scheduled_post.id');

        $this->actingAs($user, 'sanctum')->patchJson("/api/v1/scheduled-posts/{$id}", [
            'scheduled_at' => now()->subHour()->toIso8601String(),
        ])->assertStatus(422);

        $cancelled = $this->actingAs($user, 'sanctum')->patchJson("/api/v1/scheduled-posts/{$id}", [
            'status' => 'cancelled',
        ]);
        $cancelled->assertStatus(200);
        $this->assertSame(ScheduledPost::STATUS_CANCELLED, $cancelled->json('scheduled_post.status'));
    }

    public function test_schedule_update_other_users_row_forbidden(): void
    {
        $owner = User::factory()->create();
        $other = User::factory()->create();
        $job = $this->createJob($owner);
        $clip = $this->createReadyClip($owner, $job);

        $created = $this->actingAs($owner, 'sanctum')->postJson('/api/v1/scheduled-posts', [
            'clip_id' => $clip->id,
            'platform' => 'tiktok',
            'scheduled_at' => now()->addDay()->toIso8601String(),
        ])->assertStatus(201);
        $id = $created->json('scheduled_post.id');

        $this->actingAs($other, 'sanctum')->patchJson("/api/v1/scheduled-posts/{$id}", [
            'status' => 'cancelled',
        ])->assertStatus(403);
    }

    public function test_schedule_list_filters_by_job(): void
    {
        $user = User::factory()->create();
        $jobA = $this->createJob($user);
        $jobB = $this->createJob($user);
        $clipA = $this->createReadyClip($user, $jobA);
        $clipB = $this->createReadyClip($user, $jobB);

        foreach ([$clipA, $clipB] as $clip) {
            $this->actingAs($user, 'sanctum')->postJson('/api/v1/scheduled-posts', [
                'clip_id' => $clip->id,
                'platform' => 'tiktok',
                'scheduled_at' => now()->addDay()->toIso8601String(),
            ])->assertStatus(201);
        }

        $list = $this->actingAs($user, 'sanctum')
            ->getJson('/api/v1/scheduled-posts?job_id=' . $jobA['id']);
        $list->assertStatus(200);
        $rows = $list->json('scheduled_posts');
        $this->assertCount(1, $rows);
        $this->assertSame($clipA->id, $rows[0]['clip_id']);
    }
}
