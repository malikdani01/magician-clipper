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

        return response()->json(['voices' => $voices]);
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
