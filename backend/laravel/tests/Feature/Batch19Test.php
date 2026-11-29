<?php

namespace Tests\Feature;

use App\Models\Clip;
use App\Models\ClipRerender;
use App\Models\ProcessingJob;
use App\Models\StockFootageSetting;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Storage;
use Tests\TestCase;

/**
 * Batch 19 (2026-11-29): prompt moment search, B-roll, transcript
 * editor (+ /me timeout fix is a frontend change — its proof is the
 * Playwright script, not this suite). The backend carries the
 * validation + storage; the worker scores the prompt, overlays the
 * stock and applies the transcript cuts (see Batch19Tests in the
 * worker suite).
 */
class Batch19Test extends TestCase
{
    use RefreshDatabase;

    private const MUSE_KEY = 'test-muse-key-1234567890abcdef';

    private function museHeaders(): array
    {
        return ['X-Muse-Api-Key' => self::MUSE_KEY];
    }

    protected function setUp(): void
    {
        parent::setUp();
        config(['app.muse_job_api_key' => self::MUSE_KEY]);
        Storage::fake('local');
    }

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

    private function createReadyClip(User $user, array $job): Clip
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
            'status' => Clip::STATUS_READY,
            'output_path' => 'clips/'.$jobRow->id.'/clip.mp4',
        ]);
    }

    /** A real 2s MP4 (lavfi colour + tone) ffprobe accepts. */
    private function realClipFile(): UploadedFile
    {
        $path = sys_get_temp_dir().'/batch19-test-clip.mp4';
        $cmd = ['ffmpeg', '-y', '-v', 'error',
            '-f', 'lavfi', '-i', 'color=c=green:s=320x180:d=2:r=30',
            '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
            '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20',
            '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', $path];
        $proc = proc_open($cmd, [1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes);
        $stderr = stream_get_contents($pipes[2]);
        $code = proc_close($proc);
        $this->assertSame(0, $code, $stderr);
        $this->assertFileExists($path);

        return new UploadedFile($path, 'clip.mp4', 'video/mp4', null, true);
    }

    // -- Prompt moment search --------------------------------------

    public function test_moment_prompt_stored_trimmed_and_null_by_default(): void
    {
        $user = User::factory()->create();
        $job = $this->createJob($user, ['moment_prompt' => '  the funny part  ']);
        $stored = ProcessingJob::findOrFail($job['id'])->settings;
        $this->assertSame('the funny part', $stored['moment_prompt']);

        $plain = $this->createJob($user);
        $plainStored = ProcessingJob::findOrFail($plain['id'])->settings;
        $this->assertNull($plainStored['moment_prompt']);
    }

    public function test_moment_prompt_over_200_chars_is_422(): void
    {
        $user = User::factory()->create();
        $this->actingAs($user, 'sanctum')->postJson('/api/v1/jobs', [
            'platform' => 'tiktok',
            'aspect_ratio' => '9:16',
            'clip_count' => 3,
            'duration_mode' => 'exact',
            'duration_seconds' => 30,
            'source_url' => 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
            'moment_prompt' => str_repeat('x', 201),
        ])->assertStatus(422);
    }

    public function test_moment_prompt_excludes_manual_windows_and_series(): void
    {
        $user = User::factory()->create();
        $base = [
            'platform' => 'tiktok',
            'aspect_ratio' => '9:16',
            'clip_count' => 2,
            'duration_mode' => 'exact',
            'duration_seconds' => 30,
            'source_url' => 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
            'moment_prompt' => 'the hook',
        ];
        $this->actingAs($user, 'sanctum')->postJson('/api/v1/jobs', array_merge($base, [
            'manual_windows' => [['start' => 2, 'end' => 12]],
        ]))->assertStatus(422);
        $this->actingAs($user, 'sanctum')->postJson('/api/v1/jobs', array_merge($base, [
            'series_parts' => 3,
        ]))->assertStatus(422);
    }

    // -- B-roll ------------------------------------------------------

    public function test_b_roll_off_by_default_and_on_when_sent(): void
    {
        $user = User::factory()->create();
        $plain = $this->createJob($user);
        $this->assertFalse(ProcessingJob::findOrFail($plain['id'])->settings['b_roll']);

        $on = $this->createJob($user, ['b_roll' => true]);
        $this->assertTrue(ProcessingJob::findOrFail($on['id'])->settings['b_roll']);
    }

    public function test_muse_clip_upload_stores_b_roll_fields(): void
    {
        $user = User::factory()->create();
        $job = $this->createJob($user, ['b_roll' => true]);
        $this->patchJson(
            "/api/v1/muse/jobs/{$job['id']}/status",
            ['status' => 'Processing'],
            $this->museHeaders()
        )->assertStatus(200);

        $response = $this->post(
            "/api/v1/muse/jobs/{$job['id']}/clips",
            [
                'file' => $this->realClipFile(),
                'start_seconds' => 0,
                'end_seconds' => 2,
                'duration_seconds' => 2,
                'b_roll_applied' => 'true',
                'b_roll_segments' => json_encode([[0.5, 1.5]]),
                'b_roll_source_url' => 'https://www.pexels.com/video/test-123/',
                'b_roll_file_url' => 'https://videos.pexels.com/video-files/test-123.mp4',
            ],
            $this->museHeaders()
        );
        $response->assertStatus(201);

        $clip = Clip::findOrFail($response->json('clip.id'));
        $this->assertTrue($clip->b_roll_applied);
        $this->assertSame([[0.5, 1.5]], $clip->b_roll_segments);
        $this->assertSame('https://www.pexels.com/video/test-123/', $clip->b_roll_source_url);
        $this->assertSame('https://videos.pexels.com/video-files/test-123.mp4', $clip->b_roll_file_url);
    }

    // -- Stock footage settings --------------------------------------

    public function test_stock_footage_show_null_then_save_never_returns_key(): void
    {
        $user = User::factory()->create();

        $this->actingAs($user, 'sanctum')->getJson('/api/v1/stock-footage')
            ->assertStatus(200)
            ->assertJsonPath('stock_footage', null);

        // First save without a key is a 422 — there is nothing to keep.
        $this->actingAs($user, 'sanctum')->patchJson('/api/v1/stock-footage', [
            'enabled' => true,
        ])->assertStatus(422);

        $response = $this->actingAs($user, 'sanctum')->patchJson('/api/v1/stock-footage', [
            'api_key' => 'test-pexels-key-abcdef',
            'enabled' => true,
        ]);
        $response->assertStatus(200);
        $response->assertJsonPath('stock_footage.api_key_saved', true);
        $response->assertJsonPath('stock_footage.enabled', true);
        // The key value itself never comes back.
        $this->assertStringNotContainsString(
            'test-pexels-key-abcdef', $response->getContent()
        );
    }

    public function test_stock_footage_test_reports_bad_key_honestly(): void
    {
        $user = User::factory()->create();
        StockFootageSetting::create([
            'user_id' => $user->id,
            'api_key' => 'bad-key',
            'enabled' => true,
        ]);

        Http::fake([
            'api.pexels.com/*' => Http::response(['error' => 'Unauthorized'], 401),
        ]);
        $this->actingAs($user, 'sanctum')->postJson('/api/v1/stock-footage/test')
            ->assertStatus(422)
            ->assertJsonPath('ok', false);
    }

    public function test_stock_footage_test_reports_working_key(): void
    {
        $user = User::factory()->create();
        StockFootageSetting::create([
            'user_id' => $user->id,
            'api_key' => 'good-key',
            'enabled' => true,
        ]);

        Http::fake([
            'api.pexels.com/*' => Http::response(['total_results' => 42, 'videos' => []], 200),
        ]);
        $this->actingAs($user, 'sanctum')->postJson('/api/v1/stock-footage/test')
            ->assertStatus(200)
            ->assertJsonPath('ok', true);
    }

    public function test_muse_stock_key_returns_key_only_when_configured(): void
    {
        $user = User::factory()->create();
        $job = $this->createJob($user, ['b_roll' => true]);

        // No setting saved yet.
        $this->getJson(
            "/api/v1/muse/jobs/{$job['id']}/stock-key",
            $this->museHeaders()
        )->assertStatus(200)->assertJsonPath('configured', false);

        StockFootageSetting::create([
            'user_id' => $user->id,
            'api_key' => 'worker-key-123',
            'enabled' => true,
        ]);
        $this->getJson(
            "/api/v1/muse/jobs/{$job['id']}/stock-key",
            $this->museHeaders()
        )->assertStatus(200)
            ->assertJsonPath('configured', true)
            ->assertJsonPath('api_key', 'worker-key-123');

        // Saved but disabled = not configured (the user switched it off).
        StockFootageSetting::where('user_id', $user->id)->update(['enabled' => false]);
        $this->getJson(
            "/api/v1/muse/jobs/{$job['id']}/stock-key",
            $this->museHeaders()
        )->assertStatus(200)->assertJsonPath('configured', false);
    }

    // -- Transcript upload + read ------------------------------------

    public function test_muse_transcript_upload_stores_segments(): void
    {
        $user = User::factory()->create();
        $job = $this->createJob($user);

        $segments = [
            ['start' => 0.0, 'end' => 2.5, 'text' => 'Hello world', 'words' => [
                ['start' => 0.0, 'end' => 1.0, 'word' => 'Hello'],
                ['start' => 1.0, 'end' => 2.5, 'word' => 'world'],
            ]],
            ['start' => 2.5, 'end' => 5.0, 'text' => 'Second line'],
        ];
        $this->postJson(
            "/api/v1/muse/jobs/{$job['id']}/transcript",
            ['segments' => $segments],
            $this->museHeaders()
        )->assertStatus(200)->assertJsonPath('segments', 2);

        $stored = ProcessingJob::findOrFail($job['id'])->transcript_segments;
        $this->assertCount(2, $stored);
        $this->assertSame('Hello world', $stored[0]['text']);
        $this->assertSame('world', $stored[0]['words'][1]['word']);
    }

    public function test_muse_transcript_upload_rejects_malformed_segment(): void
    {
        $user = User::factory()->create();
        $job = $this->createJob($user);

        $this->postJson(
            "/api/v1/muse/jobs/{$job['id']}/transcript",
            ['segments' => [['start' => 0.0, 'end' => 2.5]]],
            $this->museHeaders()
        )->assertStatus(422);
    }

    public function test_job_transcript_get_returns_null_when_none_and_segments_when_set(): void
    {
        $user = User::factory()->create();
        $job = $this->createJob($user);

        $this->actingAs($user, 'sanctum')->getJson("/api/v1/jobs/{$job['id']}/transcript")
            ->assertStatus(200)
            ->assertJsonPath('segments', null);

        ProcessingJob::findOrFail($job['id'])->update(['transcript_segments' => [
            ['start' => 0.0, 'end' => 1.0, 'text' => 'Hi'],
        ]]);
        $this->actingAs($user, 'sanctum')->getJson("/api/v1/jobs/{$job['id']}/transcript")
            ->assertStatus(200)
            ->assertJsonPath('segments.0.text', 'Hi');

        // Another user cannot read it.
        $other = User::factory()->create();
        $this->actingAs($other, 'sanctum')->getJson("/api/v1/jobs/{$job['id']}/transcript")
            ->assertStatus(403);
    }

    // -- Transcript edit ----------------------------------------------

    public function test_transcript_edit_queues_rerender_with_cuts(): void
    {
        $user = User::factory()->create();
        $job = $this->createJob($user);
        $clip = $this->createReadyClip($user, $job);

        $response = $this->actingAs($user, 'sanctum')->postJson(
            "/api/v1/clips/{$clip->id}/transcript-edit",
            ['transcript_cuts' => [[2.0, 4.0], [10.0, 12.0]], 'edited_text' => 'kept words'],
        );
        $response->assertStatus(202);

        $rerender = ClipRerender::findOrFail($response->json('rerender.id'));
        // assertEquals, not assertSame: the JSON column normalises
        // 10.0 to 10 on storage (same as Batch 18's windows).
        $this->assertEquals([[2.0, 4.0], [10.0, 12.0]], $rerender->transcript_cuts);
        $this->assertSame(ClipRerender::STATUS_QUEUED, $rerender->status);
        // Style stays the clip's own — the edit changes words, not look.
        $this->assertSame('punchy', $rerender->caption_style);
    }

    public function test_transcript_edit_rejects_out_of_window_and_gutting_cuts(): void
    {
        $user = User::factory()->create();
        $job = $this->createJob($user);
        $clip = $this->createReadyClip($user, $job);

        // Outside the 0–20s window.
        $this->actingAs($user, 'sanctum')->postJson(
            "/api/v1/clips/{$clip->id}/transcript-edit",
            ['transcript_cuts' => [[19.0, 25.0]]],
        )->assertStatus(422);

        // 17s of a 20s clip = 85% — guts the clip.
        $this->actingAs($user, 'sanctum')->postJson(
            "/api/v1/clips/{$clip->id}/transcript-edit",
            ['transcript_cuts' => [[1.0, 18.0]]],
        )->assertStatus(422);

        // A 0.05s cut is too short to be a word.
        $this->actingAs($user, 'sanctum')->postJson(
            "/api/v1/clips/{$clip->id}/transcript-edit",
            ['transcript_cuts' => [[2.0, 2.05]]],
        )->assertStatus(422);
    }

    public function test_transcript_edit_conflicts_with_in_flight_rerender(): void
    {
        $user = User::factory()->create();
        $job = $this->createJob($user);
        $clip = $this->createReadyClip($user, $job);
        ClipRerender::create([
            'clip_id' => $clip->id,
            'user_id' => $user->id,
            'caption_style' => 'punchy',
            'status' => ClipRerender::STATUS_QUEUED,
        ]);

        $this->actingAs($user, 'sanctum')->postJson(
            "/api/v1/clips/{$clip->id}/transcript-edit",
            ['transcript_cuts' => [[2.0, 4.0]]],
        )->assertStatus(409);
    }
}
