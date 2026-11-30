<?php

namespace Tests\Feature;

use App\Models\Avatar;
use App\Models\AvatarProviderSetting;
use App\Models\Clip;
use App\Models\Plan;
use App\Models\User;
use App\Support\PlanService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Storage;
use Tests\TestCase;

/**
 * Batch 23 (2026-11-30): 4K export + AI upscaling (honest no-op)
 * + faceless video + eye-contact / gaze + AI avatars + server
 * capabilities.
 *
 * The backend carries validation + plan gating + storage + the
 * key endpoints; the worker renders 4K, scores gaze, builds the
 * faceless clip and enforces the campaign-strict skips (see
 * Batch23Tests in the worker suite). Campaign-strict skipping of
 * the Batch 23 extras is a worker-side guard — the backend test
 * pins that a campaign job still STORES the flags as sent (the
 * guard, not the API, turns them off), and the worker test pins
 * the skip itself.
 */
class Batch23Test extends TestCase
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
            'clip_count' => 1,
            'duration_mode' => 'exact',
            'duration_seconds' => 30,
            'source_url' => 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        ], $overrides));
        $response->assertStatus(201);

        return $response->json('job');
    }

    private function grantPlan(User $user, string $quality): void
    {
        $plan = Plan::create([
            'name' => "Test {$quality}",
            'price_display' => 'Rs 0',
            'duration_days' => 30,
            'total_clips' => 1000,
            'daily_clips' => 100,
            'max_export_quality' => $quality,
            'features' => [],
            'active' => true,
        ]);
        PlanService::grantPlan($user, $plan);
    }

    private function createApiKey(User $user, array $scopes): array
    {
        $response = $this->actingAs($user, 'sanctum')->postJson('/api/v1/api-keys', [
            'name' => 'test-key',
            'scopes' => $scopes,
        ]);
        $response->assertStatus(201);

        return $response->json();
    }

    private function realClipFile(): UploadedFile
    {
        $path = sys_get_temp_dir().'/batch23-test-clip.mp4';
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

    // -- Job settings: defaults + validation -------------------------

    public function test_batch23_settings_default_off_and_720p(): void
    {
        $user = User::factory()->create();
        $job = $this->createJob($user);

        $this->assertSame('720p', $job['settings']['export_resolution']);
        $this->assertSame('720p', $job['settings']['export_quality']);
        $this->assertSame(720, $job['settings']['max_export_height']);
        $this->assertFalse($job['settings']['ai_upscale']);
        $this->assertFalse($job['settings']['faceless']);
        $this->assertNull($job['settings']['faceless_script']);
        $this->assertFalse($job['settings']['eye_contact']);
        $this->assertNull($job['settings']['avatar_id']);
    }

    public function test_batch23_settings_accepted_and_stored(): void
    {
        $user = User::factory()->create();
        $this->grantPlan($user, '2160p');
        $avatar = Avatar::create([
            'user_id' => $user->id,
            'name' => 'Host',
            'provider' => 'heygen',
            'provider_avatar_id' => 'heygen-avatar-1',
        ]);

        $job = $this->createJob($user, [
            'export_resolution' => '2160p',
            'ai_upscale' => true,
            'faceless' => true,
            'faceless_script' => 'Cats are funny animals in space.',
            'eye_contact' => true,
            'avatar_id' => (string) $avatar->id,
        ]);

        $this->assertSame('2160p', $job['settings']['export_resolution']);
        $this->assertSame('2160p', $job['settings']['export_quality']);
        $this->assertSame(2160, $job['settings']['max_export_height']);
        $this->assertTrue($job['settings']['ai_upscale']);
        $this->assertTrue($job['settings']['faceless']);
        $this->assertSame('Cats are funny animals in space.', $job['settings']['faceless_script']);
        $this->assertTrue($job['settings']['eye_contact']);
        $this->assertSame((string) $avatar->id, $job['settings']['avatar_id']);
    }

    // Regression (2026-11-30, live user report): the wizard sends
    // file-upload jobs as multipart FormData, where every boolean
    // arrives as the STRING "true"/"false" — and Laravel's `boolean`
    // rule only accepts true/false/1/0/"1"/"0". The Batch 23 flags
    // were missing from the store() normalisation list, so EVERY
    // file-upload job failed with 422 "The ai upscale field must be
    // true or false. (and 2 more errors)" — no clips were made at
    // all. The JSON (link-job) path was never affected: it sends
    // real booleans. This test posts multipart exactly like the
    // wizard does and pins all three flags to real booleans.
    public function test_batch23_string_booleans_from_multipart_upload_are_accepted(): void
    {
        $user = User::factory()->create();

        $response = $this->actingAs($user, 'sanctum')->post('/api/v1/jobs', [
            'platform' => 'tiktok',
            'aspect_ratio' => '9:16',
            'clip_count' => 1,
            'duration_mode' => 'exact',
            'duration_seconds' => 15,
            'captions_enabled' => 'false',
            'export_resolution' => '720p',
            'ai_upscale' => 'true',
            'faceless' => 'false',
            'eye_contact' => 'true',
            'file' => $this->realClipFile(),
        ]);

        $response->assertStatus(201);
        $job = $response->json('job');
        $this->assertTrue($job['settings']['ai_upscale']);
        $this->assertFalse($job['settings']['faceless']);
        $this->assertTrue($job['settings']['eye_contact']);
    }

    public function test_export_resolution_outside_enum_is_rejected(): void
    {
        $user = User::factory()->create();

        $this->actingAs($user, 'sanctum')->postJson('/api/v1/jobs', [
            'platform' => 'tiktok',
            'aspect_ratio' => '9:16',
            'clip_count' => 1,
            'duration_mode' => 'exact',
            'duration_seconds' => 30,
            'source_url' => 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
            'export_resolution' => '4k',
        ])->assertStatus(422)->assertJsonValidationErrors(['export_resolution']);
    }

    public function test_faceless_script_over_2000_chars_is_rejected(): void
    {
        $user = User::factory()->create();

        $this->actingAs($user, 'sanctum')->postJson('/api/v1/jobs', [
            'platform' => 'tiktok',
            'aspect_ratio' => '9:16',
            'clip_count' => 1,
            'duration_mode' => 'exact',
            'duration_seconds' => 30,
            'source_url' => 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
            'faceless' => true,
            'faceless_script' => str_repeat('a', 2001),
        ])->assertStatus(422)->assertJsonValidationErrors(['faceless_script']);
    }

    public function test_avatar_id_of_another_user_is_rejected(): void
    {
        $owner = User::factory()->create();
        $other = User::factory()->create();
        $avatar = Avatar::create([
            'user_id' => $owner->id,
            'name' => 'Owner avatar',
            'provider' => 'heygen',
        ]);

        $this->actingAs($other, 'sanctum')->postJson('/api/v1/jobs', [
            'platform' => 'tiktok',
            'aspect_ratio' => '9:16',
            'clip_count' => 1,
            'duration_mode' => 'exact',
            'duration_seconds' => 30,
            'source_url' => 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
            'avatar_id' => (string) $avatar->id,
        ])->assertStatus(422);
    }

    // -- Plan gating for 2160p ---------------------------------------

    public function test_free_user_cannot_request_2160p(): void
    {
        $user = User::factory()->create();

        $this->actingAs($user, 'sanctum')->postJson('/api/v1/jobs', [
            'platform' => 'tiktok',
            'aspect_ratio' => '9:16',
            'clip_count' => 1,
            'duration_mode' => 'exact',
            'duration_seconds' => 30,
            'source_url' => 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
            'export_resolution' => '2160p',
        ])->assertStatus(422)->assertJsonPath('error', 'export_tier_locked');
    }

    public function test_1080p_plan_user_cannot_request_2160p(): void
    {
        $user = User::factory()->create();
        $this->grantPlan($user, '1080p');

        $this->actingAs($user, 'sanctum')->postJson('/api/v1/jobs', [
            'platform' => 'tiktok',
            'aspect_ratio' => '9:16',
            'clip_count' => 1,
            'duration_mode' => 'exact',
            'duration_seconds' => 30,
            'source_url' => 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
            'export_resolution' => '2160p',
        ])->assertStatus(422)->assertJsonPath('error', 'export_tier_locked');
    }

    public function test_2160p_plan_user_gets_2160p_and_old_name_still_works(): void
    {
        $user = User::factory()->create();
        $this->grantPlan($user, '2160p');

        // The old name (export_quality) resolves the same way.
        $job = $this->createJob($user, ['export_quality' => '2160p']);
        $this->assertSame('2160p', $job['settings']['export_resolution']);
        $this->assertSame('2160p', $job['settings']['export_quality']);
        $this->assertSame(2160, $job['settings']['max_export_height']);

        // Omitted = the user's effective tier.
        $job2 = $this->createJob($user);
        $this->assertSame('2160p', $job2['settings']['export_resolution']);
        $this->assertSame(2160, $job2['settings']['max_export_height']);
    }

    // -- Public API path stores all six settings ---------------------

    public function test_public_api_job_stores_all_batch23_settings(): void
    {
        $user = User::factory()->create();
        $this->grantPlan($user, '2160p');
        $avatar = Avatar::create([
            'user_id' => $user->id,
            'name' => 'Host',
            'provider' => 'd-id',
        ]);
        $key = $this->createApiKey($user, ['jobs:create']);

        $this->app['auth']->forgetGuards();
        $response = $this->postJson('/api/v1/public/jobs', [
            'platform' => 'tiktok',
            'aspect_ratio' => '9:16',
            'clip_count' => 1,
            'duration_mode' => 'exact',
            'duration_seconds' => 30,
            'source_url' => 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
            'export_resolution' => '2160p',
            'ai_upscale' => true,
            'faceless' => true,
            'faceless_script' => 'A short script about cats.',
            'eye_contact' => true,
            'avatar_id' => (string) $avatar->id,
        ], ['Authorization' => 'Bearer '.$key['plain_text_token']]);
        $response->assertStatus(201);

        $settings = $response->json('job.settings');
        $this->assertSame('2160p', $settings['export_resolution']);
        $this->assertSame(2160, $settings['max_export_height']);
        $this->assertTrue($settings['ai_upscale']);
        $this->assertTrue($settings['faceless']);
        $this->assertSame('A short script about cats.', $settings['faceless_script']);
        $this->assertTrue($settings['eye_contact']);
        $this->assertSame((string) $avatar->id, $settings['avatar_id']);
    }

    // -- Campaign job stores flags as sent (guard is worker-side) ----

    public function test_campaign_job_stores_batch23_flags_as_sent(): void
    {
        $user = User::factory()->create();
        $job = $this->createJob($user, [
            'job_type' => 'campaign',
            'campaign_brief' => 'Make a clip about cats.',
            'ai_upscale' => true,
            'faceless' => true,
            'eye_contact' => true,
        ]);

        $this->assertTrue($job['settings']['ai_upscale']);
        $this->assertTrue($job['settings']['faceless']);
        $this->assertTrue($job['settings']['eye_contact']);
    }

    // -- Avatars ------------------------------------------------------

    public function test_avatars_index_starts_empty_and_options_list_providers(): void
    {
        $user = User::factory()->create();

        $this->actingAs($user, 'sanctum')->getJson('/api/v1/avatars')
            ->assertStatus(200)
            ->assertJsonPath('avatars', []);

        $options = $this->actingAs($user, 'sanctum')->getJson('/api/v1/avatars/options')
            ->assertStatus(200)
            ->json('providers');
        $ids = array_column($options, 'id');
        foreach (['heygen', 'd-id', 'synthesia'] as $provider) {
            $this->assertContains($provider, $ids);
        }
        foreach ($options as $provider) {
            $this->assertFalse($provider['configured']);
            $this->assertNotEmpty($provider['capabilities']);
        }
    }

    public function test_avatar_create_and_owner_scoped_delete(): void
    {
        $owner = User::factory()->create();
        $other = User::factory()->create();

        $response = $this->actingAs($owner, 'sanctum')->postJson('/api/v1/avatars', [
            'name' => 'Host',
            'provider' => 'heygen',
            'provider_avatar_id' => 'heygen-avatar-1',
            'preview_image_url' => 'https://example.com/avatar.jpg',
        ]);
        $response->assertStatus(201);
        $response->assertJsonPath('avatar.name', 'Host');
        $response->assertJsonPath('avatar.provider', 'heygen');
        $avatarId = $response->json('avatar.id');

        // Another user sees no avatars at all (no leak via the list).
        $this->actingAs($other, 'sanctum')->getJson('/api/v1/avatars')
            ->assertStatus(200)
            ->assertJsonPath('avatars', []);

        // Another user's delete is a 404, and the row survives.
        $this->actingAs($other, 'sanctum')->deleteJson("/api/v1/avatars/{$avatarId}")
            ->assertStatus(404);
        $this->assertNotNull(Avatar::find($avatarId));

        // The owner can delete it.
        $this->actingAs($owner, 'sanctum')->deleteJson("/api/v1/avatars/{$avatarId}")
            ->assertStatus(200);
        $this->assertNull(Avatar::find($avatarId));
    }

    public function test_avatar_create_with_bad_provider_is_rejected(): void
    {
        $user = User::factory()->create();

        $this->actingAs($user, 'sanctum')->postJson('/api/v1/avatars', [
            'name' => 'Host',
            'provider' => 'not-a-provider',
        ])->assertStatus(422)->assertJsonValidationErrors(['provider']);
    }

    // -- Avatar provider settings (key never returned) ---------------

    public function test_avatar_provider_settings_show_null_then_save_never_returns_key(): void
    {
        $user = User::factory()->create();

        $this->actingAs($user, 'sanctum')->getJson('/api/v1/settings/avatar-provider')
            ->assertStatus(200)
            ->assertJsonPath('provider', 'heygen')
            ->assertJsonPath('has_key', false);

        $response = $this->actingAs($user, 'sanctum')
            ->patchJson('/api/v1/settings/avatar-provider', [
                'provider' => 'heygen',
                'api_key' => 'avatar-provider-key-123',
            ]);
        $response->assertStatus(200)
            ->assertJsonPath('provider', 'heygen')
            ->assertJsonPath('has_key', true);
        $this->assertStringNotContainsString(
            'avatar-provider-key-123', $response->getContent());

        // The options now report this provider as configured.
        $options = $this->actingAs($user, 'sanctum')->getJson('/api/v1/avatars/options')
            ->assertStatus(200)->json('providers');
        $heygen = array_values(array_filter(
            $options, fn ($p) => $p['id'] === 'heygen'
        ));
        $this->assertTrue($heygen[0]['configured']);
    }

    public function test_avatar_provider_settings_test_reports_bad_key(): void
    {
        $user = User::factory()->create();
        AvatarProviderSetting::create([
            'user_id' => $user->id,
            'provider' => 'heygen',
            'api_key' => 'bad-key',
        ]);

        Http::fake(['*' => Http::response(['detail' => 'Unauthorized'], 401)]);
        $this->actingAs($user, 'sanctum')->postJson('/api/v1/settings/avatar-provider/test')
            ->assertStatus(422)
            ->assertJsonPath('ok', false);
    }

    public function test_avatar_provider_settings_test_reports_good_key(): void
    {
        $user = User::factory()->create();
        AvatarProviderSetting::create([
            'user_id' => $user->id,
            'provider' => 'heygen',
            'api_key' => 'good-key',
        ]);

        Http::fake(['*' => Http::response(['avatars' => []], 200)]);
        $this->actingAs($user, 'sanctum')->postJson('/api/v1/settings/avatar-provider/test')
            ->assertStatus(200)
            ->assertJsonPath('ok', true);
    }

    public function test_avatar_provider_settings_test_without_key_is_422(): void
    {
        $user = User::factory()->create();

        $this->actingAs($user, 'sanctum')->postJson('/api/v1/settings/avatar-provider/test')
            ->assertStatus(422)
            ->assertJsonPath('ok', false);
    }

    // -- Muse worker avatar endpoint ----------------------------------

    public function test_muse_avatar_returns_avatar_and_key_only_when_configured(): void
    {
        $user = User::factory()->create();
        $avatar = Avatar::create([
            'user_id' => $user->id,
            'name' => 'Host',
            'provider' => 'heygen',
            'provider_avatar_id' => 'heygen-avatar-1',
        ]);
        $job = $this->createJob($user, ['avatar_id' => (string) $avatar->id]);

        // No key saved yet: avatar present, not configured.
        $this->getJson(
            "/api/v1/muse/jobs/{$job['id']}/avatar",
            $this->museHeaders()
        )->assertStatus(200)
            ->assertJsonPath('configured', false)
            ->assertJsonPath('avatar.name', 'Host')
            ->assertJsonPath('api_key', null);

        AvatarProviderSetting::create([
            'user_id' => $user->id,
            'provider' => 'heygen',
            'api_key' => 'worker-avatar-key-123',
        ]);
        $this->getJson(
            "/api/v1/muse/jobs/{$job['id']}/avatar",
            $this->museHeaders()
        )->assertStatus(200)
            ->assertJsonPath('configured', true)
            ->assertJsonPath('avatar.provider_avatar_id', 'heygen-avatar-1')
            ->assertJsonPath('api_key', 'worker-avatar-key-123');
    }

    public function test_muse_avatar_without_avatar_id_is_not_configured(): void
    {
        $user = User::factory()->create();
        $job = $this->createJob($user);

        $this->getJson(
            "/api/v1/muse/jobs/{$job['id']}/avatar",
            $this->museHeaders()
        )->assertStatus(200)
            ->assertJsonPath('configured', false)
            ->assertJsonPath('avatar', null);
    }

    public function test_muse_avatar_requires_muse_auth(): void
    {
        $user = User::factory()->create();
        $job = $this->createJob($user);

        $this->getJson("/api/v1/muse/jobs/{$job['id']}/avatar")
            ->assertStatus(401);
    }

    // -- Capabilities -------------------------------------------------

    public function test_capabilities_endpoint_shape(): void
    {
        $user = User::factory()->create();

        $response = $this->actingAs($user, 'sanctum')->getJson('/api/v1/capabilities')
            ->assertStatus(200);
        $payload = $response->json();

        $this->assertFalse($payload['export_4k']);
        $this->assertSame(
            '4K export is disabled on this server — a 15s 2160p clip needed ~2.6 GB RAM and ~6 minutes for the bare encode alone, and the full render pipeline ran out of memory and failed (proven 2026-11-30, job 140). Enable on a larger server with CLIPPER_EXPORT_4K=1.',
            $payload['export_4k_reason']);
        $this->assertFalse($payload['ai_upscale']);
        $this->assertStringContainsString('GPU', $payload['ai_upscale_reason']);
        $this->assertFalse($payload['eye_contact_correction']);
        $this->assertNotEmpty($payload['eye_contact_correction_reason']);
        $this->assertCount(3, $payload['avatar_providers']);
        foreach ($payload['avatar_providers'] as $provider) {
            $this->assertFalse($provider['configured']);
            $this->assertNotEmpty($provider['capabilities']);
        }
    }

    public function test_capabilities_export_4k_enabled_by_env_override(): void
    {
        $user = User::factory()->create();

        putenv('CLIPPER_EXPORT_4K=1');
        try {
            $payload = $this->actingAs($user, 'sanctum')->getJson('/api/v1/capabilities')
                ->assertStatus(200)->json();
        } finally {
            putenv('CLIPPER_EXPORT_4K');
        }

        $this->assertTrue($payload['export_4k']);
        $this->assertNull($payload['export_4k_reason']);
    }

    public function test_capabilities_avatar_configured_after_key_saved(): void
    {
        $user = User::factory()->create();
        AvatarProviderSetting::create([
            'user_id' => $user->id,
            'provider' => 'd-id',
            'api_key' => 'some-key',
        ]);

        $payload = $this->actingAs($user, 'sanctum')->getJson('/api/v1/capabilities')
            ->assertStatus(200)->json();
        $byId = [];
        foreach ($payload['avatar_providers'] as $provider) {
            $byId[$provider['id']] = $provider['configured'];
        }
        $this->assertTrue($byId['d-id']);
        $this->assertFalse($byId['heygen']);
        $this->assertFalse($byId['synthesia']);
    }

    // -- Gaze fields ride on the clip upload --------------------------

    public function test_muse_clip_upload_stores_gaze_score(): void
    {
        $user = User::factory()->create();
        $job = $this->createJob($user);

        $this->patchJson(
            "/api/v1/muse/jobs/{$job['id']}/status",
            ['status' => 'Processing'],
            $this->museHeaders()
        )->assertStatus(200);

        $response = $this->post(
            "/api/v1/muse/jobs/{$job['id']}/clips",
            [
                'file' => $this->realClipFile(),
                'title' => 'Clip 1',
                'start_seconds' => 0,
                'end_seconds' => 15,
                'duration_seconds' => 15,
                'gaze_score' => 78,
                'gaze_faces' => 8,
            ],
            $this->museHeaders()
        );
        $response->assertStatus(201);

        $clip = Clip::find($response->json('clip.id'));
        $this->assertNotNull($clip);
        $this->assertSame(78, $clip->gaze_score);
        $this->assertSame(8, $clip->gaze_faces);
    }

    public function test_muse_clip_upload_rejects_gaze_score_over_100(): void
    {
        $user = User::factory()->create();
        $job = $this->createJob($user);

        $this->patchJson(
            "/api/v1/muse/jobs/{$job['id']}/status",
            ['status' => 'Processing'],
            $this->museHeaders()
        )->assertStatus(200);

        $this->post(
            "/api/v1/muse/jobs/{$job['id']}/clips",
            [
                'file' => $this->realClipFile(),
                'title' => 'Clip 1',
                'start_seconds' => 0,
                'end_seconds' => 15,
                'duration_seconds' => 15,
                'gaze_score' => 101,
            ],
            $this->museHeaders()
        )->assertStatus(422);
    }
}
