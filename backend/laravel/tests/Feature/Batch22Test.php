<?php

namespace Tests\Feature;

use App\Models\ClonedVoice;
use App\Models\ProcessingJob;
use App\Models\User;
use App\Models\VoiceCloneSetting;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Storage;
use Tests\TestCase;

/**
 * Batch 22 (2026-11-29): AI voiceover / voice clone + overdub /
 * dubbing / background removal.
 *
 * The backend carries validation + storage + the key endpoints;
 * the worker synthesises the audio and cuts out the background
 * (see Batch22Tests in the worker suite). Campaign-strict skipping
 * of the four features is a worker-side guard — the backend test
 * pins that a campaign job still STORES the flags as sent (the
 * guard, not the API, turns them off), and the worker test pins
 * the skip itself.
 */
class Batch22Test extends TestCase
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

    // -- Job settings: defaults + validation -------------------------

    public function test_batch22_settings_default_off(): void
    {
        $user = User::factory()->create();
        $job = $this->createJob($user);

        $this->assertFalse($job['settings']['voiceover']);
        $this->assertNull($job['settings']['voiceover_text']);
        $this->assertNull($job['settings']['voiceover_voice']);
        $this->assertNull($job['settings']['voice_clone_id']);
        $this->assertNull($job['settings']['overdub_text']);
        $this->assertFalse($job['settings']['dubbing']);
        $this->assertNull($job['settings']['dubbing_language']);
        $this->assertFalse($job['settings']['background_removal']);
        $this->assertSame('blur', $job['settings']['background_mode']);
        $this->assertNull($job['settings']['background_color']);
    }

    public function test_batch22_settings_accepted_and_stored(): void
    {
        $user = User::factory()->create();
        $job = $this->createJob($user, [
            'voiceover' => true,
            'voiceover_text' => 'Welcome back to the channel.',
            'voiceover_voice' => 'Puck',
            'voice_clone_id' => 'voice-abc-123',
            'overdub_text' => 'Say it again, clearly.',
            'dubbing' => true,
            'dubbing_language' => 'es',
            'background_removal' => true,
            'background_mode' => 'solid',
            'background_color' => '#05050f',
        ]);

        $this->assertTrue($job['settings']['voiceover']);
        $this->assertSame('Welcome back to the channel.', $job['settings']['voiceover_text']);
        $this->assertSame('Puck', $job['settings']['voiceover_voice']);
        $this->assertSame('voice-abc-123', $job['settings']['voice_clone_id']);
        $this->assertSame('Say it again, clearly.', $job['settings']['overdub_text']);
        $this->assertTrue($job['settings']['dubbing']);
        $this->assertSame('es', $job['settings']['dubbing_language']);
        $this->assertTrue($job['settings']['background_removal']);
        $this->assertSame('solid', $job['settings']['background_mode']);
        $this->assertSame('#05050f', $job['settings']['background_color']);
    }

    public function test_voiceover_text_over_500_chars_is_rejected(): void
    {
        $user = User::factory()->create();

        $this->actingAs($user, 'sanctum')->postJson('/api/v1/jobs', [
            'platform' => 'tiktok',
            'aspect_ratio' => '9:16',
            'clip_count' => 1,
            'duration_mode' => 'exact',
            'duration_seconds' => 30,
            'source_url' => 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
            'voiceover' => true,
            'voiceover_text' => str_repeat('a', 501),
        ])->assertStatus(422)->assertJsonValidationErrors(['voiceover_text']);
    }

    public function test_voice_clone_without_overdub_text_is_rejected(): void
    {
        $user = User::factory()->create();

        $this->actingAs($user, 'sanctum')->postJson('/api/v1/jobs', [
            'platform' => 'tiktok',
            'aspect_ratio' => '9:16',
            'clip_count' => 1,
            'duration_mode' => 'exact',
            'duration_seconds' => 30,
            'source_url' => 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
            'voice_clone_id' => 'voice-abc-123',
        ])->assertStatus(422);
    }

    public function test_unknown_dubbing_language_is_rejected(): void
    {
        $user = User::factory()->create();

        foreach (['xx', 'auto', 'english', 'roman_urdu'] as $bad) {
            $this->actingAs($user, 'sanctum')->postJson('/api/v1/jobs', [
                'platform' => 'tiktok',
                'aspect_ratio' => '9:16',
                'clip_count' => 1,
                'duration_mode' => 'exact',
                'duration_seconds' => 30,
                'source_url' => 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
                'dubbing' => true,
                'dubbing_language' => $bad,
            ])->assertStatus(422)->assertJsonValidationErrors(['dubbing_language']);
        }
    }

    public function test_english_is_a_valid_dubbing_language(): void
    {
        // English is the most common dubbing target; the Whisper
        // list spells it only as the legacy word 'english', so the
        // ISO code 'en' must be accepted here (regression: it was
        // missing from the first Batch 22 list, blocking es→en).
        $user = User::factory()->create();
        $job = $this->createJob($user, [
            'dubbing' => true,
            'dubbing_language' => 'en',
        ]);

        $this->assertTrue($job['settings']['dubbing']);
        $this->assertSame('en', $job['settings']['dubbing_language']);
    }

    public function test_background_mode_and_color_validation(): void
    {
        $user = User::factory()->create();
        $base = [
            'platform' => 'tiktok',
            'aspect_ratio' => '9:16',
            'clip_count' => 1,
            'duration_mode' => 'exact',
            'duration_seconds' => 30,
            'source_url' => 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        ];

        $this->actingAs($user, 'sanctum')->postJson('/api/v1/jobs', array_merge($base, [
            'background_removal' => true, 'background_mode' => 'sepia',
        ]))->assertStatus(422)->assertJsonValidationErrors(['background_mode']);

        $this->actingAs($user, 'sanctum')->postJson('/api/v1/jobs', array_merge($base, [
            'background_removal' => true, 'background_mode' => 'solid',
            'background_color' => 'red',
        ]))->assertStatus(422)->assertJsonValidationErrors(['background_color']);

        $this->actingAs($user, 'sanctum')->postJson('/api/v1/jobs', array_merge($base, [
            'background_removal' => true, 'background_mode' => 'solid',
            'background_color' => '#05050f',
        ]))->assertStatus(201);
    }

    public function test_campaign_job_stores_batch22_flags_as_sent(): void
    {
        // The campaign-strict GUARD is worker-side (it turns the
        // flags off at process time and says so in the job note).
        // The API stores what was sent — the guard must see it.
        $user = User::factory()->create();
        $job = $this->createJob($user, [
            'job_type' => 'campaign',
            'campaign_brief' => 'Keep it clean. No extras.',
            'voiceover' => true,
            'dubbing' => true,
            'background_removal' => true,
            'voice_clone_id' => 'voice-abc-123',
            'overdub_text' => 'Fixed line.',
        ]);

        $this->assertTrue($job['settings']['voiceover']);
        $this->assertTrue($job['settings']['dubbing']);
        $this->assertTrue($job['settings']['background_removal']);
        $this->assertSame('voice-abc-123', $job['settings']['voice_clone_id']);
    }

    // -- Voice clone settings (key never returned) -------------------

    public function test_voice_clone_settings_show_null_then_save_never_returns_key(): void
    {
        $user = User::factory()->create();

        $this->actingAs($user, 'sanctum')->getJson('/api/v1/settings/voice-clone')
            ->assertStatus(200)
            ->assertJsonPath('has_key', false)
            ->assertJsonPath('provider', 'elevenlabs');

        // First save without a key is a 422 — there is nothing to keep.
        $this->actingAs($user, 'sanctum')->patchJson('/api/v1/settings/voice-clone', [
            'provider' => 'elevenlabs',
        ])->assertStatus(422);

        $response = $this->actingAs($user, 'sanctum')->patchJson('/api/v1/settings/voice-clone', [
            'api_key' => 'test-voice-key-abcdef',
        ]);
        $response->assertStatus(200);
        $response->assertJsonPath('has_key', true);
        $response->assertJsonPath('provider', 'elevenlabs');
        // The key value itself never comes back.
        $this->assertStringNotContainsString(
            'test-voice-key-abcdef', $response->getContent()
        );

        $this->actingAs($user, 'sanctum')->getJson('/api/v1/settings/voice-clone')
            ->assertStatus(200)
            ->assertJsonPath('has_key', true);
        $this->assertStringNotContainsString(
            'test-voice-key-abcdef',
            $this->actingAs($user, 'sanctum')->getJson('/api/v1/settings/voice-clone')->getContent()
        );
    }

    public function test_voice_clone_settings_test_reports_bad_and_good_key(): void
    {
        $user = User::factory()->create();
        VoiceCloneSetting::create([
            'user_id' => $user->id,
            'provider' => 'elevenlabs',
            'api_key' => 'bad-key',
        ]);

        // One fake for both calls: a second Http::fake(['*' => ...])
        // would NOT replace the first '*' stub (stubs match in
        // insertion order), so the 401 would win forever. Sequence
        // the answers instead.
        $calls = 0;
        Http::fake(function () use (&$calls) {
            $calls++;
            return $calls === 1
                ? Http::response(['detail' => 'Unauthorized'], 401)
                : Http::response(['subscription' => ['tier' => 'free']], 200);
        });
        $this->actingAs($user, 'sanctum')->postJson('/api/v1/settings/voice-clone/test')
            ->assertStatus(422)
            ->assertJsonPath('ok', false);

        $this->actingAs($user, 'sanctum')->postJson('/api/v1/settings/voice-clone/test')
            ->assertStatus(200)
            ->assertJsonPath('ok', true);
    }

    public function test_voice_clone_settings_test_without_key_is_422(): void
    {
        $user = User::factory()->create();

        $this->actingAs($user, 'sanctum')->postJson('/api/v1/settings/voice-clone/test')
            ->assertStatus(422)
            ->assertJsonPath('ok', false);
    }

    // -- Cloned voices ------------------------------------------------

    public function test_voices_index_starts_empty_and_tts_options_list_gemini_voices(): void
    {
        $user = User::factory()->create();

        $this->actingAs($user, 'sanctum')->getJson('/api/v1/voices')
            ->assertStatus(200)
            ->assertJsonPath('voices', []);

        $options = $this->actingAs($user, 'sanctum')->getJson('/api/v1/voices/tts-options')
            ->assertStatus(200)
            ->json('voices');
        $ids = array_column($options, 'id');
        foreach (['Kore', 'Puck', 'Charon', 'Fenrir', 'Aoede', 'Leda', 'Orus', 'Zephyr'] as $name) {
            $this->assertContains($name, $ids);
        }
        foreach ($options as $voice) {
            $this->assertSame('gemini', $voice['provider']);
        }
    }

    public function test_voice_create_without_key_is_422_not_configured(): void
    {
        $user = User::factory()->create();

        $this->actingAs($user, 'sanctum')->post('/api/v1/voices', [
            'name' => 'My voice',
            'provider' => 'elevenlabs',
            'reference_audio' => UploadedFile::fake()->create('reference.mp3', 100, 'audio/mpeg'),
        ])->assertStatus(422)->assertJsonPath('error', 'voice_clone_not_configured');
        $this->assertSame(0, ClonedVoice::count());
    }

    public function test_voice_create_with_saved_key_calls_provider_and_stores_row(): void
    {
        $user = User::factory()->create();
        VoiceCloneSetting::create([
            'user_id' => $user->id,
            'provider' => 'elevenlabs',
            'api_key' => 'provider-key-123',
        ]);

        Http::fake([
            '*' => Http::response(['voice_id' => 'eleven-voice-xyz'], 200),
        ]);

        $response = $this->actingAs($user, 'sanctum')->post('/api/v1/voices', [
            'name' => 'My voice',
            'provider' => 'elevenlabs',
            'reference_audio' => UploadedFile::fake()->create('reference.mp3', 100, 'audio/mpeg'),
        ]);
        $response->assertStatus(201);
        $response->assertJsonPath('voice.name', 'My voice');
        $response->assertJsonPath('voice.provider', 'elevenlabs');
        $response->assertJsonPath('voice.voice_id', 'eleven-voice-xyz');
        $this->assertNotNull($response->json('voice.sample_url'));

        Http::assertSent(function ($request) {
            return $request->hasHeader('xi-api-key', 'provider-key-123')
                && str_contains($request->url(), '/v1/voices/add');
        });
        $this->assertSame(1, ClonedVoice::count());
        // The key value never appears in the response.
        $this->assertStringNotContainsString('provider-key-123', $response->getContent());
    }

    public function test_voice_create_provider_401_is_422_and_creates_nothing(): void
    {
        $user = User::factory()->create();
        VoiceCloneSetting::create([
            'user_id' => $user->id,
            'provider' => 'elevenlabs',
            'api_key' => 'bad-key',
        ]);

        Http::fake(['*' => Http::response(['detail' => 'Unauthorized'], 401)]);

        $this->actingAs($user, 'sanctum')->post('/api/v1/voices', [
            'name' => 'My voice',
            'provider' => 'elevenlabs',
            'reference_audio' => UploadedFile::fake()->create('reference.mp3', 100, 'audio/mpeg'),
        ])->assertStatus(422);
        $this->assertSame(0, ClonedVoice::count());
    }

    public function test_voices_are_owner_scoped_on_delete_and_tts_options(): void
    {
        $owner = User::factory()->create();
        $other = User::factory()->create();
        $voice = ClonedVoice::create([
            'user_id' => $owner->id,
            'name' => 'Owner voice',
            'provider' => 'elevenlabs',
            'voice_id' => 'eleven-voice-1',
        ]);

        // Another user sees no voices at all (no leak via the list).
        $this->actingAs($other, 'sanctum')->getJson('/api/v1/voices')
            ->assertStatus(200)
            ->assertJsonPath('voices', []);

        // Another user's delete is a 404, and the row survives.
        Http::fake(['*' => Http::response([], 200)]);
        $this->actingAs($other, 'sanctum')->deleteJson("/api/v1/voices/{$voice->id}")
            ->assertStatus(404);
        $this->assertNotNull(ClonedVoice::find($voice->id));

        // The owner's tts-options include the cloned voice under its
        // provider voice_id (the value a job's voice_clone_id carries).
        $options = $this->actingAs($owner, 'sanctum')->getJson('/api/v1/voices/tts-options')
            ->assertStatus(200)->json('voices');
        $cloned = array_values(array_filter(
            $options, fn ($v) => $v['id'] === 'eleven-voice-1'
        ));
        $this->assertCount(1, $cloned);
        $this->assertSame('Owner voice', $cloned[0]['label']);
        $this->assertSame('elevenlabs', $cloned[0]['provider']);

        // The owner can delete it.
        $this->actingAs($owner, 'sanctum')->deleteJson("/api/v1/voices/{$voice->id}")
            ->assertStatus(200);
        $this->assertNull(ClonedVoice::find($voice->id));
    }

    // -- Muse worker key endpoint -------------------------------------

    public function test_muse_voice_clone_key_returns_key_only_when_configured(): void
    {
        $user = User::factory()->create();
        $job = $this->createJob($user, [
            'voice_clone_id' => 'eleven-voice-1',
            'overdub_text' => 'Fixed line.',
        ]);

        // No setting saved yet.
        $this->getJson(
            "/api/v1/muse/jobs/{$job['id']}/voice-clone-key",
            $this->museHeaders()
        )->assertStatus(200)->assertJsonPath('configured', false);

        VoiceCloneSetting::create([
            'user_id' => $user->id,
            'provider' => 'elevenlabs',
            'api_key' => 'worker-voice-key-123',
        ]);
        $this->getJson(
            "/api/v1/muse/jobs/{$job['id']}/voice-clone-key",
            $this->museHeaders()
        )->assertStatus(200)
            ->assertJsonPath('configured', true)
            ->assertJsonPath('api_key', 'worker-voice-key-123');
    }

    public function test_muse_voice_clone_key_requires_muse_auth(): void
    {
        $user = User::factory()->create();
        $job = $this->createJob($user);

        $this->getJson("/api/v1/muse/jobs/{$job['id']}/voice-clone-key")
            ->assertStatus(401);
    }
}
