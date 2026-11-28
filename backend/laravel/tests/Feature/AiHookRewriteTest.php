<?php

namespace Tests\Feature;

use App\Models\Clip;
use App\Models\ProcessingJob;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Storage;
use Tests\TestCase;

/**
 * AI hook rewrite (List #2 item 8, own batch after Batch 18,
 * 2026-11-29): Gemini rewrites the opening hook + title +
 * description per clip. The setting is a Step 2 wizard toggle,
 * default ON; the worker falls back honestly when it is off or
 * the API fails. The AI title rides in title_suggestion and the
 * AI hashtags in hashtags (only when the clip had none); the hook,
 * description, model, original opening line and skip reason have
 * their own clip columns.
 */
class AiHookRewriteTest extends TestCase
{
    use RefreshDatabase;

    private const MUSE_KEY = 'test-muse-key-1234567890abcdef';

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

    protected function setUp(): void
    {
        parent::setUp();
        config(['app.muse_job_api_key' => self::MUSE_KEY]);
        Storage::fake('local');
    }

    public function test_ai_hook_rewrite_defaults_on(): void
    {
        $user = User::factory()->create();
        $job = $this->createJob($user);

        $stored = ProcessingJob::findOrFail($job['id'])->settings;
        $this->assertTrue($stored['ai_hook_rewrite']);
    }

    public function test_ai_hook_rewrite_explicit_false_stored(): void
    {
        $user = User::factory()->create();
        $job = $this->createJob($user, ['ai_hook_rewrite' => false]);

        $stored = ProcessingJob::findOrFail($job['id'])->settings;
        $this->assertFalse($stored['ai_hook_rewrite']);
    }

    public function test_ai_hook_rewrite_invalid_value_is_422(): void
    {
        $user = User::factory()->create();

        $this->actingAs($user, 'sanctum')->postJson('/api/v1/jobs', [
            'platform' => 'tiktok',
            'aspect_ratio' => '9:16',
            'clip_count' => 3,
            'duration_mode' => 'exact',
            'duration_seconds' => 30,
            'source_url' => 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
            'ai_hook_rewrite' => 'maybe',
        ])->assertStatus(422)->assertJsonValidationErrors(['ai_hook_rewrite']);
    }

    public function test_ai_hook_rewrite_string_true_from_form_data_is_accepted(): void
    {
        // The wizard sends settings as FormData strings ("true" /
        // "false"); the controller must normalise them before the
        // boolean rule runs, or every wizard job with the toggle
        // on would 422.
        $user = User::factory()->create();
        $file = new UploadedFile(
            base_path('../../demo/demo-source-3min.mp4'),
            'source.mp4',
            'video/mp4',
            null,
            true
        );

        $response = $this->actingAs($user, 'sanctum')->post('/api/v1/jobs', [
            'platform' => 'tiktok',
            'aspect_ratio' => '9:16',
            'clip_count' => 3,
            'duration_mode' => 'exact',
            'duration_seconds' => 30,
            'file' => $file,
            'ai_hook_rewrite' => 'true',
        ]);
        $response->assertStatus(201);

        $stored = ProcessingJob::findOrFail($response->json('job.id'))->settings;
        $this->assertTrue($stored['ai_hook_rewrite']);
    }

    public function test_ai_hook_rewrite_round_trips_through_preset(): void
    {
        $user = User::factory()->create();

        $this->actingAs($user, 'sanctum')
            ->postJson('/api/v1/presets', [
                'name' => 'AI hook off',
                'settings' => [
                    'platform' => 'tiktok',
                    'aspect_ratio' => '9:16',
                    'clip_count' => 3,
                    'duration_mode' => 'exact',
                    'duration_seconds' => 30,
                    'ai_hook_rewrite' => false,
                ],
            ])
            ->assertStatus(201)
            ->assertJsonPath('preset.settings.ai_hook_rewrite', false);

        $this->actingAs($user, 'sanctum')
            ->getJson('/api/v1/presets')
            ->assertStatus(200)
            ->assertJsonPath('presets.0.settings.ai_hook_rewrite', false);
    }

    public function test_preset_with_invalid_ai_hook_rewrite_is_rejected(): void
    {
        $user = User::factory()->create();

        $this->actingAs($user, 'sanctum')
            ->postJson('/api/v1/presets', [
                'name' => 'Bad AI hook',
                'settings' => [
                    'platform' => 'tiktok',
                    'aspect_ratio' => '9:16',
                    'clip_count' => 3,
                    'duration_mode' => 'exact',
                    'duration_seconds' => 30,
                    'ai_hook_rewrite' => 'maybe',
                ],
            ])
            ->assertStatus(422)
            ->assertJsonValidationErrors(['settings.ai_hook_rewrite']);
    }

    public function test_store_clip_stores_ai_hook_fields(): void
    {
        $user = User::factory()->create();
        $job = $this->createJob($user);
        $this->patchJson(
            "/api/v1/muse/jobs/{$job['id']}/status",
            ['status' => 'Processing'],
            ['X-Muse-Api-Key' => self::MUSE_KEY]
        )->assertStatus(200);

        $file = new UploadedFile(
            base_path('../../demo/demo-source-3min.mp4'),
            'clip.mp4',
            'video/mp4',
            null,
            true
        );
        $this->post(
            "/api/v1/muse/jobs/{$job['id']}/clips",
            [
                'file' => $file,
                'title' => 'Clip 1',
                'title_suggestion' => 'The AI Title',
                'ai_hook' => 'Stop scrolling — this changes everything',
                'ai_description' => 'A short AI-written description.',
                'ai_model' => 'gemini-2.5-flash',
                'ai_original_opening' => 'So today I wanted to talk about',
            ],
            ['X-Muse-Api-Key' => self::MUSE_KEY]
        )->assertStatus(201);

        $clip = Clip::where('job_id', $job['id'])->first();
        $this->assertNotNull($clip);
        $this->assertSame('The AI Title', $clip->title_suggestion);
        $this->assertSame('Stop scrolling — this changes everything', $clip->ai_hook);
        $this->assertSame('A short AI-written description.', $clip->ai_description);
        $this->assertSame('gemini-2.5-flash', $clip->ai_model);
        $this->assertSame('So today I wanted to talk about', $clip->ai_original_opening);
        $this->assertNull($clip->ai_fallback_reason);

        // The user-facing job detail (toUserArray) must carry the AI
        // fields too, or the frontend AI card has nothing to show.
        $detail = $this->actingAs($user, 'sanctum')
            ->getJson("/api/v1/jobs/{$job['id']}");
        $detail->assertStatus(200);
        $detailClip = collect($detail->json('job.clips'))->firstWhere('id', $clip->id);
        $this->assertSame('Stop scrolling — this changes everything', $detailClip['ai_hook']);
        $this->assertSame('gemini-2.5-flash', $detailClip['ai_model']);
        $this->assertSame('A short AI-written description.', $detailClip['ai_description']);
        $this->assertSame('So today I wanted to talk about', $detailClip['ai_original_opening']);

        // The worker payload carries the AI fields on the clip, so a
        // re-render reuses the stored hook instead of calling
        // Gemini again.
        $this->getJson(
            "/api/v1/muse/jobs/{$job['id']}",
            ['X-Muse-Api-Key' => self::MUSE_KEY]
        )->assertStatus(200)
            ->assertJsonPath('job.clips.0.ai_hook', 'Stop scrolling — this changes everything')
            ->assertJsonPath('job.clips.0.ai_model', 'gemini-2.5-flash')
            ->assertJsonPath('job.clips.0.title_suggestion', 'The AI Title');
    }

    public function test_store_clip_rejects_overlong_ai_hook(): void
    {
        $user = User::factory()->create();
        $job = $this->createJob($user);
        $this->patchJson(
            "/api/v1/muse/jobs/{$job['id']}/status",
            ['status' => 'Processing'],
            ['X-Muse-Api-Key' => self::MUSE_KEY]
        )->assertStatus(200);

        $file = new UploadedFile(
            base_path('../../demo/demo-source-3min.mp4'),
            'clip.mp4',
            'video/mp4',
            null,
            true
        );
        $this->post(
            "/api/v1/muse/jobs/{$job['id']}/clips",
            ['file' => $file, 'ai_hook' => str_repeat('x', 121)],
            ['X-Muse-Api-Key' => self::MUSE_KEY]
        )->assertStatus(422)->assertJsonValidationErrors(['ai_hook']);
    }
}
