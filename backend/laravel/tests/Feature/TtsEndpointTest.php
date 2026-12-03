<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

/**
 * Round 4 (Studio Editor §5): POST /api/v1/voices/tts — Gemini
 * text-to-speech, mirroring the worker's `_gemini_tts_audio`.
 *
 * - No GEMINI_API_KEY → 422 gemini_not_configured (never a fake call).
 * - Voice outside GEMINI_TTS_VOICES → 422.
 * - Fake 200 with an inline WAV → 200 + the WAV bytes back.
 * - Fake 200 with raw PCM → 200 + WAV bytes (RIFF header present).
 * - Fake 503 → 502.
 *
 * The provider is faked with Http::fake; no real key or network call
 * is ever made. The key value is never asserted or logged.
 */
class TtsEndpointTest extends TestCase
{
    use RefreshDatabase;

    private const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent*';

    protected function setUp(): void
    {
        parent::setUp();
        $this->setGeminiKey('test-gemini-key');
    }

    protected function tearDown(): void
    {
        $this->setGeminiKey(null);
        parent::tearDown();
    }

    private function setGeminiKey(?string $key): void
    {
        if ($key === null) {
            putenv('GEMINI_API_KEY');
            unset($_ENV['GEMINI_API_KEY']);
        } else {
            putenv("GEMINI_API_KEY={$key}");
            $_ENV['GEMINI_API_KEY'] = $key;
        }
    }

    private function fakeGeminiOk(string $base64Audio, ?string $mimeType = null): void
    {
        Http::fake([
            self::GEMINI_URL => Http::response([
                'candidates' => [[
                    'content' => ['parts' => [[
                        'inlineData' => array_filter([
                            'mimeType' => $mimeType,
                            'data' => $base64Audio,
                        ], fn ($v) => $v !== null),
                    ]]],
                ]],
            ], 200),
        ]);
    }

    private function minimalWavBytes(): string
    {
        // 44-byte RIFF header + 4 bytes of silence (24 kHz mono s16le).
        return \App\Http\Controllers\Api\V1\ClonedVoiceController::wrapPcmAsWav("\x00\x00\x00\x00");
    }

    public function test_tts_without_key_is_422_not_configured(): void
    {
        $this->setGeminiKey(null);
        $user = User::factory()->create();

        $this->actingAs($user, 'sanctum')->postJson('/api/v1/voices/tts', [
            'text' => 'Hello world',
            'voice' => 'Kore',
        ])->assertStatus(422)->assertJsonPath('error', 'gemini_not_configured');
    }

    public function test_tts_options_reports_gemini_not_configured_without_key(): void
    {
        $this->setGeminiKey(null);
        $user = User::factory()->create();

        $this->actingAs($user, 'sanctum')->getJson('/api/v1/voices/tts-options')
            ->assertOk()
            ->assertJsonPath('gemini_configured', false)
            ->assertJsonCount(8, 'voices');
    }

    public function test_tts_options_reports_gemini_configured_with_key(): void
    {
        $user = User::factory()->create();

        $this->actingAs($user, 'sanctum')->getJson('/api/v1/voices/tts-options')
            ->assertOk()
            ->assertJsonPath('gemini_configured', true)
            ->assertJsonCount(8, 'voices');
    }

    public function test_tts_with_unknown_voice_is_422(): void
    {
        $user = User::factory()->create();

        $this->actingAs($user, 'sanctum')->postJson('/api/v1/voices/tts', [
            'text' => 'Hello world',
            'voice' => 'NotARealVoice',
        ])->assertStatus(422);
    }

    public function test_tts_with_empty_text_is_422(): void
    {
        $user = User::factory()->create();

        $this->actingAs($user, 'sanctum')->postJson('/api/v1/voices/tts', [
            'text' => '',
            'voice' => 'Kore',
        ])->assertStatus(422);
    }

    public function test_tts_returns_wav_bytes_when_provider_returns_wav(): void
    {
        $user = User::factory()->create();
        $wav = $this->minimalWavBytes();
        $this->fakeGeminiOk(base64_encode($wav), 'audio/wav');

        $response = $this->actingAs($user, 'sanctum')->postJson('/api/v1/voices/tts', [
            'text' => 'Hello world',
            'voice' => 'Kore',
        ]);

        $response->assertStatus(200);
        $this->assertSame('audio/wav', $response->headers->get('Content-Type'));
        $this->assertSame($wav, $response->getContent());
    }

    public function test_tts_wraps_raw_pcm_as_wav(): void
    {
        $user = User::factory()->create();
        // Raw 24 kHz mono s16le PCM: 4800 bytes = 0.1 s of silence.
        $pcm = str_repeat("\x00", 4800);
        $this->fakeGeminiOk(base64_encode($pcm), 'audio/L16;rate=24000');

        $response = $this->actingAs($user, 'sanctum')->postJson('/api/v1/voices/tts', [
            'text' => 'Hello world',
            'voice' => 'Puck',
        ]);

        $response->assertStatus(200);
        $content = $response->getContent();
        $this->assertSame('RIFF', substr($content, 0, 4));
        $this->assertSame('WAVE', substr($content, 8, 4));
        $this->assertSame(44 + 4800, strlen($content));
    }

    public function test_tts_provider_503_is_502(): void
    {
        $user = User::factory()->create();
        Http::fake([
            self::GEMINI_URL => Http::response(['error' => ['message' => 'Unavailable']], 503),
        ]);

        $response = $this->actingAs($user, 'sanctum')->postJson('/api/v1/voices/tts', [
            'text' => 'Hello world',
            'voice' => 'Kore',
        ]);

        $response->assertStatus(502);
        $this->assertStringContainsString('503', $response->json('message'));
    }

    public function test_tts_requires_authentication(): void
    {
        $this->postJson('/api/v1/voices/tts', [
            'text' => 'Hello world',
            'voice' => 'Kore',
        ])->assertStatus(401);
    }
}
