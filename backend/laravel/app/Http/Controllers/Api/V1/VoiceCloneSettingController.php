<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\VoiceCloneSetting;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Http;
use Illuminate\Validation\Rule;

/**
 * Batch 22 (2026-11-29): the user's voice-clone provider key
 * (ElevenLabs) for voice cloning / overdub — mirrors the
 * StockFootageController pattern exactly.
 *
 * - GET /api/v1/settings/voice-clone — provider + whether a key is
 *   saved (never the key itself).
 * - PATCH /api/v1/settings/voice-clone — save the key. Stored
 *   ENCRYPTED (model cast) and never returned or logged.
 * - POST /api/v1/settings/voice-clone/test — actually calls the
 *   provider with the saved key (one tiny request) and reports the
 *   real outcome: a bad key returns 401 here, never a fake "OK".
 *   No key is ever sent anywhere except the provider's API (or the
 *   VOICE_CLONE_API_URL override).
 */
class VoiceCloneSettingController extends Controller
{
    public function show(Request $request)
    {
        $settings = VoiceCloneSetting::where('user_id', $request->user()->id)->first();

        return response()->json(
            $settings === null
                ? ['provider' => VoiceCloneSetting::PROVIDER_ELEVENLABS, 'has_key' => false]
                : $settings->toUserArray()
        );
    }

    public function update(Request $request)
    {
        $validated = $request->validate([
            'provider' => ['sometimes', 'string', Rule::in(VoiceCloneSetting::PROVIDERS)],
            'api_key' => ['nullable', 'string', 'max:255'],
        ]);

        $user = $request->user();
        $existing = VoiceCloneSetting::where('user_id', $user->id)->first();

        if ($existing === null && empty($validated['api_key'])) {
            return response()->json([
                'error' => 'validation_error',
                'message' => 'A voice-clone API key is required when saving voice clone settings for the first time.',
            ], 422);
        }

        $data = [
            'provider' => $validated['provider'] ?? $existing?->provider ?? VoiceCloneSetting::PROVIDER_ELEVENLABS,
        ];
        if (! empty($validated['api_key'])) {
            $data['api_key'] = $validated['api_key'];
        }

        if ($existing === null) {
            $settings = VoiceCloneSetting::create(array_merge(
                ['user_id' => $user->id],
                $data
            ));
        } else {
            $existing->update($data);
            $settings = $existing->fresh();
        }

        return response()->json($settings->toUserArray());
    }

    /**
     * POST /api/v1/settings/voice-clone/test — prove the saved key
     * works before the user clones a voice: one real provider
     * request (GET /v1/user). Any failure returns the real outcome
     * (401 = bad key, unreachable = network) — never a fake "OK".
     * The key value never appears in the response or the logs.
     */
    public function test(Request $request)
    {
        $settings = VoiceCloneSetting::where('user_id', $request->user()->id)->first();
        if ($settings === null || empty($settings->api_key)) {
            return response()->json([
                'ok' => false,
                'message' => 'No voice-clone API key saved yet — save one first, then test.',
            ], 422);
        }

        try {
            $response = Http::withHeaders([
                'xi-api-key' => $settings->api_key,
            ])->timeout(15)->get(
                ClonedVoiceController::providerBaseUrl().'/v1/user'
            );
        } catch (\Throwable $e) {
            return response()->json([
                'ok' => false,
                'message' => 'Could not reach the voice-clone provider: '.$e->getMessage(),
            ], 422);
        }

        if ($response->status() === 401) {
            return response()->json([
                'ok' => false,
                'message' => 'The voice-clone provider rejected the saved key (401) — check the key and save it again.',
            ], 422);
        }
        if (! $response->successful()) {
            return response()->json([
                'ok' => false,
                'message' => "The voice-clone provider returned HTTP {$response->status()} — the key could not be verified.",
            ], 422);
        }

        return response()->json([
            'ok' => true,
            'message' => 'Connected to the voice-clone provider — the key works.',
        ]);
    }
}
