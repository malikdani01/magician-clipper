<?php

namespace Tests\Feature;

use App\Models\Clip;
use App\Models\MediaAsset;
use App\Models\ProcessingJob;
use App\Models\User;
use App\Models\WebhookDelivery;
use App\Models\WebhookSubscription;
use App\Support\WebhookDispatcher;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Storage;
use Tests\TestCase;

/**
 * Batch 20 (2026-11-29): public API + webhooks + EDL export.
 *
 * - API keys are Sanctum tokens with explicit scopes, named
 *   "public:<label>"; the plaintext is returned exactly once.
 * - The public API (/api/v1/public/*) accepts ONLY those keys —
 *   a session/login token gets 401, a wrong-scope key gets 403,
 *   another user's records get 403.
 * - Webhooks fire signed (HMAC-SHA256) on real transitions only,
 *   retry once on failure, and every attempt is logged.
 * - EDL / FCPXML timelines are built from the clips' REAL source
 *   windows (timecode at the source fps when known, else 30).
 */
class Batch20Test extends TestCase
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

    private function createReadyClip(User $user, array $job, array $overrides = []): Clip
    {
        $jobRow = ProcessingJob::findOrFail($job['id']);

        return Clip::create(array_merge([
            'project_id' => $jobRow->project_id,
            'job_id' => $jobRow->id,
            'title' => 'Clip 1',
            'start_seconds' => 9.0,
            'end_seconds' => 29.0,
            'duration_seconds' => 20.0,
            'aspect_ratio' => '9:16',
            'status' => Clip::STATUS_READY,
            'output_path' => 'clips/'.$jobRow->id.'/clip.mp4',
        ], $overrides));
    }

    /** A real 2s MP4 (lavfi colour + tone) ffprobe accepts. */
    private function realClipFile(): UploadedFile
    {
        $path = sys_get_temp_dir().'/batch20-test-clip.mp4';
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

    private function createApiKey(User $user, array $scopes, string $name = 'test-key'): array
    {
        $response = $this->actingAs($user, 'sanctum')->postJson('/api/v1/api-keys', [
            'name' => $name,
            'scopes' => $scopes,
        ]);
        $response->assertStatus(201);

        return $response->json();
    }

    private function publicGet(string $url, string $token)
    {
        // actingAs() from an earlier call in the same test leaves a
        // guard user with NO token behind, which would win over the
        // Bearer header — forget the guards so this request resolves
        // auth from the header alone (as a real HTTP request does).
        $this->app['auth']->forgetGuards();

        return $this->getJson($url, ['Authorization' => 'Bearer '.$token]);
    }

    private function publicPost(string $url, array $data, string $token)
    {
        $this->app['auth']->forgetGuards();

        return $this->postJson($url, $data, ['Authorization' => 'Bearer '.$token]);
    }

    private function createWebhook(User $user, array $events, string $url = 'https://example.com/hook'): array
    {
        $response = $this->actingAs($user, 'sanctum')->postJson('/api/v1/webhooks', [
            'url' => $url,
            'events' => $events,
        ]);
        $response->assertStatus(201);

        return $response->json();
    }

    private function driveJobToReady(array $job): void
    {
        // Processing first (clips can only upload while Processing),
        // then a real clip upload, then Ready.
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
                'start_seconds' => 9,
                'end_seconds' => 29,
                'duration_seconds' => 20,
            ],
            $this->museHeaders()
        )->assertStatus(201);

        $this->patchJson(
            "/api/v1/muse/jobs/{$job['id']}/status",
            ['status' => 'Ready'],
            $this->museHeaders()
        )->assertStatus(200);
    }

    // -- API keys ------------------------------------------------------

    public function test_api_key_create_returns_plaintext_once_and_list_never_shows_it(): void
    {
        $user = User::factory()->create();
        $created = $this->createApiKey($user, ['jobs:read', 'clips:read']);

        $this->assertNotEmpty($created['plain_text_token']);
        $this->assertSame('test-key', $created['api_key']['name']);
        $this->assertSame(['jobs:read', 'clips:read'], $created['api_key']['scopes']);

        $list = $this->actingAs($user, 'sanctum')->getJson('/api/v1/api-keys');
        $list->assertStatus(200);
        $list->assertJsonCount(1, 'api_keys');
        // No key value anywhere in the list response.
        $this->assertStringNotContainsString(
            $created['plain_text_token'],
            json_encode($list->json())
        );
        $this->assertArrayNotHasKey('plain_text_token', $list->json('api_keys')[0]);
    }

    public function test_api_key_create_with_invalid_scope_is_422(): void
    {
        $user = User::factory()->create();
        $this->actingAs($user, 'sanctum')->postJson('/api/v1/api-keys', [
            'name' => 'bad',
            'scopes' => ['admin:all'],
        ])->assertStatus(422);
    }

    public function test_public_jobs_list_works_with_scoped_key(): void
    {
        $user = User::factory()->create();
        $job = $this->createJob($user);
        $key = $this->createApiKey($user, ['jobs:read']);

        $response = $this->publicGet('/api/v1/public/jobs', $key['plain_text_token']);
        $response->assertStatus(200);
        $ids = collect($response->json('data'))->pluck('id')->all();
        $this->assertContains($job['id'], $ids);
    }

    public function test_public_api_rejects_session_login_token(): void
    {
        $user = User::factory()->create();
        $loginToken = $user->createToken('api')->plainTextToken;

        $this->publicGet('/api/v1/public/jobs', $loginToken)->assertStatus(401);
    }

    public function test_public_api_rejects_wrong_scope_key(): void
    {
        $user = User::factory()->create();
        $key = $this->createApiKey($user, ['clips:read']);

        $this->publicGet('/api/v1/public/jobs', $key['plain_text_token'])->assertStatus(403);
    }

    public function test_public_api_scopes_to_key_owner(): void
    {
        $owner = User::factory()->create();
        $other = User::factory()->create();
        $job = $this->createJob($owner);
        $clip = $this->createReadyClip($owner, $job);
        $key = $this->createApiKey($other, ['jobs:read', 'clips:read']);

        $this->publicGet("/api/v1/public/jobs/{$job['id']}", $key['plain_text_token'])
            ->assertStatus(403);
        $this->publicGet("/api/v1/public/clips/{$clip->id}", $key['plain_text_token'])
            ->assertStatus(403);
        // And the owner's own key CAN read them.
        $ownerKey = $this->createApiKey($owner, ['jobs:read', 'clips:read'], 'owner-key');
        $this->publicGet("/api/v1/public/jobs/{$job['id']}", $ownerKey['plain_text_token'])
            ->assertStatus(200);
    }

    public function test_revoked_key_is_401(): void
    {
        $user = User::factory()->create();
        $key = $this->createApiKey($user, ['jobs:read']);
        $keyId = $key['api_key']['id'];

        $this->actingAs($user, 'sanctum')
            ->deleteJson("/api/v1/api-keys/{$keyId}")
            ->assertStatus(200);

        $this->publicGet('/api/v1/public/jobs', $key['plain_text_token'])->assertStatus(401);
    }

    public function test_public_job_create_uses_same_validation_and_limits(): void
    {
        $user = User::factory()->create();
        $key = $this->createApiKey($user, ['jobs:read', 'jobs:create']);

        $response = $this->publicPost('/api/v1/public/jobs', [
            'platform' => 'tiktok',
            'aspect_ratio' => '9:16',
            'clip_count' => 2,
            'duration_mode' => 'exact',
            'duration_seconds' => 20,
            'source_url' => 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        ], $key['plain_text_token']);
        $response->assertStatus(201);
        $this->assertSame('queued', $response->json('job.status'));

        // A read-only key cannot create.
        $readKey = $this->createApiKey($user, ['jobs:read'], 'read-only');
        $this->publicPost('/api/v1/public/jobs', [
            'platform' => 'tiktok',
            'aspect_ratio' => '9:16',
            'clip_count' => 2,
            'duration_mode' => 'exact',
            'duration_seconds' => 20,
            'source_url' => 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        ], $readKey['plain_text_token'])->assertStatus(403);
    }

    public function test_public_clip_show_exposes_no_internal_paths(): void
    {
        $user = User::factory()->create();
        $job = $this->createJob($user);
        $clip = $this->createReadyClip($user, $job);
        $key = $this->createApiKey($user, ['clips:read']);

        $response = $this->publicGet("/api/v1/public/clips/{$clip->id}", $key['plain_text_token']);
        $response->assertStatus(200);
        $body = $response->json('clip');
        $this->assertArrayNotHasKey('output_path', $body);
        $this->assertArrayNotHasKey('thumbnail_path', $body);
        $this->assertStringContainsString("/api/v1/clips/{$clip->id}/download", $body['download_url']);
        $this->assertEquals(9.0, $body['start_seconds']);
        $this->assertEquals(29.0, $body['end_seconds']);
    }

    // -- Webhooks ------------------------------------------------------

    public function test_webhook_create_returns_secret_once_and_list_never_shows_it(): void
    {
        $user = User::factory()->create();
        $created = $this->createWebhook($user, ['job.ready']);

        $this->assertNotEmpty($created['secret']);
        $this->assertTrue($created['webhook']['secret_saved']);

        $list = $this->actingAs($user, 'sanctum')->getJson('/api/v1/webhooks');
        $list->assertStatus(200);
        $this->assertStringNotContainsString($created['secret'], json_encode($list->json()));
        $this->assertArrayNotHasKey('secret', $list->json('webhooks')[0]);
    }

    public function test_webhook_create_rejects_http_and_unknown_events(): void
    {
        $user = User::factory()->create();
        $this->actingAs($user, 'sanctum')->postJson('/api/v1/webhooks', [
            'url' => 'http://example.com/hook',
            'events' => ['job.ready'],
        ])->assertStatus(422);
        $this->actingAs($user, 'sanctum')->postJson('/api/v1/webhooks', [
            'url' => 'https://example.com/hook',
            'events' => ['job.teleported'],
        ])->assertStatus(422);
    }

    public function test_webhook_job_ready_fires_signed_delivery(): void
    {
        Http::fake();
        $user = User::factory()->create();
        $created = $this->createWebhook($user, ['job.ready']);
        $subId = $created['webhook']['id'];
        $job = $this->createJob($user);

        $this->driveJobToReady($job);

        $recorded = Http::recorded(
            fn ($request) => $request->url() === 'https://example.com/hook'
        )->values();
        $this->assertCount(1, $recorded, 'exactly one job.ready delivery expected');
        [$request] = $recorded[0];
        $this->assertSame('job.ready', $request->header('X-Magician-Event')[0]);
        // The fake client decodes the JSON body into data(); re-encode
        // it exactly as the dispatcher did to verify the signature.
        $payload = $request->data();
        $this->assertIsArray($payload);
        $body = json_encode($payload, JSON_UNESCAPED_SLASHES);
        $this->assertSame('job.ready', $payload['event']);
        $this->assertSame($job['id'], $payload['job']['id']);
        $this->assertSame('ready', $payload['job']['status']);
        $this->assertCount(1, $payload['job']['clips']);

        // The signature must verify against the stored secret.
        $secret = WebhookSubscription::findOrFail($subId)->secret;
        $this->assertSame(
            WebhookDispatcher::signature($secret, $body),
            $request->header('X-Magician-Signature')[0]
        );

        $this->assertSame(1, WebhookDelivery::where('webhook_subscription_id', $subId)->count());
        $delivery = WebhookDelivery::where('webhook_subscription_id', $subId)->first();
        $this->assertSame('job.ready', $delivery->event);
        $this->assertSame(200, $delivery->status_code);
        $this->assertNull($delivery->error);
    }

    public function test_webhook_failed_delivery_retries_once_and_logs_both_attempts(): void
    {
        $calls = 0;
        Http::fake(function () use (&$calls) {
            $calls++;
            return $calls === 1 ? Http::response('boom', 500) : Http::response('ok', 200);
        });
        $user = User::factory()->create();
        $created = $this->createWebhook($user, ['job.ready']);
        $subId = $created['webhook']['id'];
        $job = $this->createJob($user);

        $this->driveJobToReady($job);

        $this->assertSame(2, $calls, 'one retry after the first failure');
        $deliveries = WebhookDelivery::where('webhook_subscription_id', $subId)
            ->orderBy('attempt')->get();
        $this->assertCount(2, $deliveries);
        $this->assertSame(500, $deliveries[0]->status_code);
        $this->assertSame(1, $deliveries[0]->attempt);
        $this->assertSame(200, $deliveries[1]->status_code);
        $this->assertSame(2, $deliveries[1]->attempt);
        $this->assertNotNull(WebhookSubscription::findOrFail($subId)->last_delivery_at);
    }

    public function test_webhook_job_failed_fires_and_clip_ready_fires_on_upload(): void
    {
        Http::fake();
        $user = User::factory()->create();
        $this->createWebhook($user, ['job.failed', 'clip.ready']);
        $job = $this->createJob($user);

        // Clip upload while Processing -> clip.ready.
        $this->patchJson(
            "/api/v1/muse/jobs/{$job['id']}/status",
            ['status' => 'Processing'],
            $this->museHeaders()
        )->assertStatus(200);
        $clipResponse = $this->post(
            "/api/v1/muse/jobs/{$job['id']}/clips",
            [
                'file' => $this->realClipFile(),
                'title' => 'Clip 1',
                'start_seconds' => 9,
                'end_seconds' => 29,
                'duration_seconds' => 20,
            ],
            $this->museHeaders()
        );
        $clipResponse->assertStatus(201);
        $clipId = $clipResponse->json('clip.id');

        $clipCalls = Http::recorded(
            fn ($request) => $request->header('X-Magician-Event')[0] === 'clip.ready'
        )->values();
        $this->assertCount(1, $clipCalls);
        $clipPayload = $clipCalls[0][0]->data();
        $this->assertSame($clipId, $clipPayload['clip']['id']);
        $this->assertSame($job['id'], $clipPayload['job']['id']);

        // Failure -> job.failed.
        $this->patchJson(
            "/api/v1/muse/jobs/{$job['id']}/status",
            ['status' => 'Failed', 'error_reason' => 'render exploded'],
            $this->museHeaders()
        )->assertStatus(200);
        $failedCalls = Http::recorded(
            fn ($request) => $request->header('X-Magician-Event')[0] === 'job.failed'
        )->values();
        $this->assertCount(1, $failedCalls);
        $failedPayload = $failedCalls[0][0]->data();
        $this->assertSame($job['id'], $failedPayload['job']['id']);
        $this->assertSame('failed', $failedPayload['job']['status']);
    }

    // -- EDL export ----------------------------------------------------

    private function edlJob(User $user): array
    {
        $job = $this->createJob($user);
        $jobRow = ProcessingJob::findOrFail($job['id']);
        $asset = MediaAsset::create([
            'project_id' => $jobRow->project_id,
            'user_id' => $user->id,
            'original_filename' => 'Long Video.mp4',
            'stored_filename' => 'long-video.mp4',
            'mime' => 'video/mp4',
            'extension' => 'mp4',
            'size_bytes' => 123456,
            'duration_seconds' => 120.0,
            'width' => 1080,
            'height' => 1920,
            'fps' => 30.0,
            'storage_path' => 'sources/long-video.mp4',
            'status' => MediaAsset::STATUS_READY,
        ]);
        $jobRow->update(['media_asset_id' => $asset->id]);
        $this->createReadyClip($user, $job, [
            'title' => 'Clip 1', 'start_seconds' => 9.0, 'end_seconds' => 29.0, 'duration_seconds' => 20.0,
        ]);
        $this->createReadyClip($user, $job, [
            'title' => 'Clip 2', 'start_seconds' => 30.0, 'end_seconds' => 50.0, 'duration_seconds' => 20.0,
        ]);

        return $job;
    }

    public function test_edl_contains_real_windows_and_cumulative_record_timecode(): void
    {
        $user = User::factory()->create();
        $job = $this->edlJob($user);

        $response = $this->actingAs($user, 'sanctum')
            ->get("/api/v1/jobs/{$job['id']}/edl");
        $response->assertStatus(200);
        $this->assertStringStartsWith('text/plain', $response->headers->get('Content-Type'));
        $body = $response->getContent();
        // Source windows (30 fps): 9.0 -> 00:00:09:00, 29.0 -> 00:00:29:00.
        $this->assertStringContainsString('00:00:09:00 00:00:29:00 00:00:00:00 00:00:20:00', $body);
        $this->assertStringContainsString('00:00:30:00 00:00:50:00 00:00:20:00 00:00:40:00', $body);
        // Reel from the source filename, header names the source.
        $this->assertStringContainsString('LONGVIDE', $body);
        $this->assertStringContainsString('Long Video.mp4', $body);
        $this->assertStringContainsString('FCM: NON-DROP FRAME', $body);
        $this->assertStringContainsString(
            'attachment; filename="job-'.$job['id'].'-timeline.edl"',
            $response->headers->get('Content-Disposition')
        );
    }

    public function test_fcpxml_contains_real_windows_and_source_dimensions(): void
    {
        $user = User::factory()->create();
        $job = $this->edlJob($user);

        $response = $this->actingAs($user, 'sanctum')
            ->get("/api/v1/jobs/{$job['id']}/edl?format=fcpxml");
        $response->assertStatus(200);
        $body = $response->getContent();
        // 9s = 270/30s, 20s = 600/30s, 30s = 900/30s, 50s = 1500/30s.
        $this->assertStringContainsString('start="270/30s"', $body);
        $this->assertStringContainsString('duration="600/30s"', $body);
        $this->assertStringContainsString('start="900/30s"', $body);
        $this->assertStringContainsString('duration="1200/30s"', $body);
        $this->assertStringContainsString('Long Video.mp4', $body);
        $this->assertStringContainsString('width="1080" height="1920"', $body);
        $this->assertStringContainsString('<fcpxml version="1.10">', $body);
    }

    public function test_edl_with_no_ready_clips_is_422_not_an_empty_file(): void
    {
        $user = User::factory()->create();
        $job = $this->createJob($user);

        $this->actingAs($user, 'sanctum')
            ->get("/api/v1/jobs/{$job['id']}/edl")
            ->assertStatus(422)
            ->assertJsonPath('error', 'no_clips');
    }

    public function test_edl_unknown_format_and_other_user_are_rejected(): void
    {
        $user = User::factory()->create();
        $other = User::factory()->create();
        $job = $this->edlJob($user);

        $this->actingAs($user, 'sanctum')
            ->get("/api/v1/jobs/{$job['id']}/edl?format=xml2")
            ->assertStatus(422);
        $this->actingAs($other, 'sanctum')
            ->get("/api/v1/jobs/{$job['id']}/edl")
            ->assertStatus(403);
    }

    public function test_edl_works_over_the_public_api_with_read_scope(): void
    {
        $user = User::factory()->create();
        $job = $this->edlJob($user);
        $key = $this->createApiKey($user, ['jobs:read']);

        $response = $this->publicGet(
            "/api/v1/public/jobs/{$job['id']}/edl",
            $key['plain_text_token']
        );
        $response->assertStatus(200);
        $this->assertStringContainsString('00:00:09:00 00:00:29:00', $response->getContent());
    }
}
