<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\ClonedVoice;
use App\Models\VoiceCloneSetting;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

/**
 * Batch 22 (2026-11-29): the user's cloned voices (voice cloning /
 * overdub) + the Gemini TTS voice list.
 *
 * - GET /api/v1/voices — the user's cloned voices (owner-scoped).
 * - POST /api/v1/voices — clone a voice from a reference recording
 *   via the provider (ElevenLabs). The provider key comes from env
 *   (VOICE_CLONE_API_KEY) first, else the saved setting; with
 *   neither, a 422 voice_clone_not_configured — never a fake voice.
 *   The provider base URL is overridable via VOICE_CLONE_API_URL
 *   (for the local mock). The key value is never returned or logged.
 * - DELETE /api/v1/voices/{id} — owner only; another user's id is
 *   a 404, never a 403 leak.
 * - GET /api/v1/voices/tts-options — the static Gemini TTS voices
 *   (Kore, Puck, Charon, Fenrir, Aoede, Leda, Orus, Zephyr) + the
 *   user's cloned voices. A cloned entry's id IS its provider
 *   voice_id — the same value a job's voice_clone_id carries.
 * - GET /api/v1/voices/{id}/sample — the owner's reference
 *   recording back (owner only).
 */
class ClonedVoiceController extends Controller
{
    /**
     * The static Gemini TTS voices (prebuilt voices). The worker
     * defaults to "Kore" when a job sends no voiceover_voice.
     */
    public const GEMINI_TTS_VOICES = [
        'Kore', 'Puck', 'Charon', 'Fenrir', 'Aoede', 'Leda', 'Orus', 'Zephyr',
    ];

    public static function providerBaseUrl(): string
    {
        return rtrim(env('VOICE_CLONE_API_URL', 'https://api.elevenlabs.io'), '/');
    }

    /**
     * The provider key for this user: env first, else the saved
     * setting. Null when neither is set — the caller turns that
     * into the honest 422, never a fake call.
     */
    public static function providerKeyFor(Request $request): ?string
    {
        $envKey = trim((string) env('VOICE_CLONE_API_KEY', ''));
        if ($envKey !== '') {
            return $envKey;
        }
        $settings = VoiceCloneSetting::where('user_id', $request->user()->id)->first();
        $saved = $settings !== null ? (string) $settings->api_key : '';

        return $saved !== '' ? $saved : null;
    }

    public function index(Request $request)
    {
        $voices = ClonedVoice::where('user_id', $request->user()->id)
            ->orderBy('created_at', 'desc')
            ->get()
            ->map(fn (ClonedVoice $voice) => $voice->toUserArray())
            ->all();

        return response()->json(['voices' => $voices]);
    }

    public function ttsOptions(Request $request)
    {
        $voices = array_map(fn (string $name) => [
            'id' => $name,
            'label' => "{$name} (Gemini)",
            'provider' => 'gemini',
        ], self::GEMINI_TTS_VOICES);

        foreach (ClonedVoice::where('user_id', $request->user()->id)
            ->orderBy('created_at', 'desc')->get() as $cloned) {
            $voices[] = [
                'id' => $cloned->voice_id,
                'label' => $cloned->name,
                'provider' => $cloned->provider,
            ];
        }

        return response()->json([
            'voices' => $voices,
            // Round 4: whether the Gemini key is set — a boolean only,
            // the key value is never returned. The editor disables
            // Generate up front when this is false instead of letting
            // the user discover it after clicking.
            'gemini_configured' => trim((string) env('GEMINI_API_KEY', '')) !== '',
        ]);
    }

    /**
     * Round 4 (Studio Editor §5): POST /api/v1/voices/tts — text to
     * speech via Gemini, mirroring the worker's `_gemini_tts_audio`
     * exactly: same model (gemini-2.5-flash-preview-tts), same request
     * shape, WAV-or-PCM-wrap. Returns the WAV bytes (audio/wav, no
     * JSON wrapper). No key → 422 gemini_not_configured; any other
     * provider failure → 502 with the provider status in the message.
     * The key value is never returned or logged.
     */
    public function tts(Request $request)
    {
        $validated = $request->validate([
            'text' => ['required', 'string', 'min:1', 'max:500'],
            'voice' => ['required', 'string', Rule::in(self::GEMINI_TTS_VOICES)],
        ]);

        $key = trim((string) env('GEMINI_API_KEY', ''));
        if ($key === '') {
            return response()->json([
                'error' => 'gemini_not_configured',
                'message' => 'Text-to-speech needs the Gemini key — add it in the server settings and try again.',
            ], 422);
        }

        $body = [
            'contents' => [['parts' => [['text' => $validated['text']]]]],
            'generationConfig' => [
                'responseModalities' => ['AUDIO'],
                'speechConfig' => ['voiceConfig' => ['prebuiltVoiceConfig' => [
                    'voiceName' => $validated['voice'],
                ]]],
            ],
        ];
        $url = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent?key='.urlencode($key);

        $response = null;
        $lastStatus = null;
        for ($attempt = 0; $attempt < 2; $attempt++) {
            try {
                $response = Http::timeout(60)->post($url, $body);
                $lastStatus = $response->status();
            } catch (\Throwable $e) {
                $response = null;
                $lastStatus = null;
                if ($attempt === 0) {
                    sleep(1);
                    continue;
                }

                return response()->json([
                    'error' => 'tts_failed',
                    'message' => 'Could not reach the speech service.',
                ], 502);
            }
            if ($response->successful()) {
                break;
            }
            // One retry on 429/5xx, like the worker.
            if ($attempt === 0 && ($lastStatus === 429 || $lastStatus >= 500)) {
                sleep(1);
                continue;
            }
            break;
        }

        if ($response === null || ! $response->successful()) {
            return response()->json([
                'error' => 'tts_failed',
                'message' => $lastStatus !== null
                    ? "The speech service returned HTTP {$lastStatus}."
                    : 'Could not reach the speech service.',
            ], 502);
        }

        $parts = $response->json('candidates.0.content.parts') ?? [];
        $inline = null;
        foreach ($parts as $part) {
            if (is_array($part) && isset($part['inlineData'])) {
                $inline = $part['inlineData'];
                break;
            }
        }
        if (! is_array($inline) || ! isset($inline['data']) || ! is_string($inline['data'])) {
            return response()->json([
                'error' => 'tts_failed',
                'message' => 'The speech service returned an unusable response.',
            ], 502);
        }
        $raw = base64_decode($inline['data'], true);
        if ($raw === false || $raw === '') {
            return response()->json([
                'error' => 'tts_failed',
                'message' => 'The speech service returned an unusable response.',
            ], 502);
        }
        $mime = (string) ($inline['mimeType'] ?? '');
        if (substr($raw, 0, 4) === 'RIFF' || str_contains(strtolower($mime), 'wav')) {
            $wav = $raw;
        } else {
            // Raw 24 kHz mono s16le PCM — wrap it as a WAV, same as the
            // worker's _wrap_pcm_as_wav.
            $wav = self::wrapPcmAsWav($raw);
        }

        return response($wav, 200)->header('Content-Type', 'audio/wav');
    }

    /**
     * Raw s16le mono PCM (24 kHz) -> a WAV byte string (44-byte RIFF
     * header, same layout as the worker's _wrap_pcm_as_wav).
     */
    public static function wrapPcmAsWav(string $pcm, int $rate = 24000): string
    {
        $dataSize = strlen($pcm);
        $header = 'RIFF'
            .pack('V', 36 + $dataSize)
            .'WAVE'
            .'fmt '
            .pack('V', 16)
            .pack('v', 1) // PCM
            .pack('v', 1) // mono
            .pack('V', $rate)
            .pack('V', $rate * 2) // byte rate (16-bit mono)
            .pack('v', 2) // block align
            .pack('v', 16) // bits per sample
            .'data'
            .pack('V', $dataSize);

        return $header.$pcm;
    }

    public function store(Request $request)
    {
        $validated = $request->validate([
            'name' => ['required', 'string', 'max:100'],
            'provider' => ['required', 'string', Rule::in(VoiceCloneSetting::PROVIDERS)],
            'reference_audio' => ['required', 'file', 'mimes:mp3,wav,m4a,ogg,flac', 'max:10240'],
        ]);

        $key = self::providerKeyFor($request);
        if ($key === null) {
            return response()->json([
                'error' => 'voice_clone_not_configured',
                'message' => 'No voice-clone API key is configured — save one on the Voices page (or set VOICE_CLONE_API_KEY) first.',
            ], 422);
        }

        $file = $request->file('reference_audio');
        $filename = Str::uuid()->toString().'.'.$file->getClientOriginalExtension();
        $samplePath = "voice-samples/{$filename}";
        Storage::disk('local')->putFileAs('voice-samples', $file, $filename);

        try {
            $response = Http::withHeaders(['xi-api-key' => $key])
                ->timeout(120)
                ->attach(
                    'files',
                    file_get_contents(Storage::disk('local')->path($samplePath)),
                    $file->getClientOriginalName()
                )
                ->post(self::providerBaseUrl().'/v1/voices/add', [
                    'name' => $validated['name'],
                ]);
        } catch (\Throwable $e) {
            Storage::disk('local')->delete($samplePath);

            return response()->json([
                'error' => 'voice_clone_failed',
                'message' => 'Could not reach the voice-clone provider: '.$e->getMessage(),
            ], 422);
        }

        if (! $response->successful()) {
            Storage::disk('local')->delete($samplePath);

            return response()->json([
                'error' => 'voice_clone_failed',
                'message' => $response->status() === 401
                    ? 'The voice-clone provider rejected the saved key (401) — check the key and save it again.'
                    : "The voice-clone provider returned HTTP {$response->status()} — the voice could not be created.",
            ], 422);
        }

        $voiceId = $response->json('voice_id');
        if (! is_string($voiceId) || $voiceId === '') {
            Storage::disk('local')->delete($samplePath);

            return response()->json([
                'error' => 'voice_clone_failed',
                'message' => 'The voice-clone provider did not return a voice id.',
            ], 422);
        }

        $voice = ClonedVoice::create([
            'user_id' => $request->user()->id,
            'name' => $validated['name'],
            'provider' => $validated['provider'],
            'voice_id' => $voiceId,
            'sample_path' => $samplePath,
        ]);

        return response()->json(['voice' => $voice->toUserArray()], 201);
    }

    public function sample(Request $request, ClonedVoice $voice)
    {
        if ($voice->user_id !== $request->user()->id) {
            return response()->json([
                'error' => 'not_found',
                'message' => 'Voice not found.',
            ], 404);
        }
        if ($voice->sample_path === null
            || ! Storage::disk('local')->exists($voice->sample_path)) {
            return response()->json([
                'error' => 'not_found',
                'message' => 'This voice has no reference recording saved.',
            ], 404);
        }

        return Storage::disk('local')->download(
            $voice->sample_path, basename($voice->sample_path)
        );
    }

    public function destroy(Request $request, ClonedVoice $voice)
    {
        if ($voice->user_id !== $request->user()->id) {
            return response()->json([
                'error' => 'not_found',
                'message' => 'Voice not found.',
            ], 404);
        }

        // Best-effort provider delete: a provider failure never
        // blocks removing the local row (the key value is never
        // logged, and the voice is gone from this panel either way).
        $key = self::providerKeyFor($request);
        if ($key !== null) {
            try {
                Http::withHeaders(['xi-api-key' => $key])
                    ->timeout(15)
                    ->delete(self::providerBaseUrl().'/v1/voices/'.urlencode($voice->voice_id));
            } catch (\Throwable) {
                // Ignore — local delete below still runs.
            }
        }

        if ($voice->sample_path !== null) {
            Storage::disk('local')->delete($voice->sample_path);
        }
        $voice->delete();

        return response()->json(['ok' => true]);
    }
}
