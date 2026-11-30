<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\Avatar;
use App\Models\AvatarProviderSetting;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Http;
use Illuminate\Validation\Rule;

/**
 * Batch 23 (2026-11-30): the user's AI-avatar provider key
 * (HeyGen / D-ID / Synthesia) — mirrors the VoiceCloneSetting
 * pattern exactly.
 *
 * - GET /api/v1/settings/avatar-provider — provider + whether a
 *   key is saved (never the key itself).
 * - PATCH /api/v1/settings/avatar-provider — save the key. Stored
 *   ENCRYPTED (model cast) and never returned or logged.
 * - POST /api/v1/settings/avatar-provider/test — actually calls
 *   the provider with the saved key (one tiny list request) and
 *   reports the real outcome: a bad key returns 401 here, never
 *   a fake "OK". No key is ever sent anywhere except the
 *   provider's API (or the AVATAR_PROVIDER_API_URL override).
 */
class AvatarProviderSettingController extends Controller
{
    /**
     * The provider base URL, overridable via
     * AVATAR_PROVIDER_API_URL (for the local mock). The default
     * depends on the provider — each provider has its own API.
     */
    public static function providerBaseUrl(string $provider): string
    {
        $override = trim((string) env('AVATAR_PROVIDER_API_URL', ''));
        if ($override !== '') {
            return rtrim($override, '/');
        }

        return match ($provider) {
            Avatar::PROVIDER_DID => 'https://api.d-id.com',
            Avatar::PROVIDER_SYNTHESIA => 'https://api.synthesia.io',
            default => 'https://api.heygen.com',
        };
    }

    /**
     * The verify request for one provider: (method, path, headers
     * builder). Each provider lists avatars differently; all three
     * calls are read-only and tiny, and all three return 401 on a
     * bad key — which is exactly what the test needs to know.
     */
    public static function verifyRequest(string $provider, string $key): array
    {
        return match ($provider) {
            Avatar::PROVIDER_DID => [
                'GET',
                self::providerBaseUrl($provider).'/avatars',
                ['Authorization' => 'Basic '.base64_encode($key.':')],
            ],
            Avatar::PROVIDER_SYNTHESIA => [
                'GET',
                self::providerBaseUrl($provider).'/v2/avatars',
                ['Authorization' => $key],
            ],
            default => [
                'GET',
                self::providerBaseUrl($provider).'/v2/avatars',
                ['X-Api-Key' => $key],
            ],
        };
    }

    public function show(Request $request)
    {
        $settings = AvatarProviderSetting::where('user_id', $request->user()->id)->first();

        return response()->json(
            $settings === null
                ? ['provider' => AvatarProviderSetting::PROVIDER_HEYGEN, 'has_key' => false]
                : $settings->toUserArray()
        );
    }

    public function update(Request $request)
    {
        $validated = $request->validate([
            'provider' => ['sometimes', 'string', Rule::in(AvatarProviderSetting::PROVIDERS)],
            'api_key' => ['nullable', 'string', 'max:255'],
        ]);

        $user = $request->user();
        $existing = AvatarProviderSetting::where('user_id', $user->id)->first();

        if ($existing === null && empty($validated['api_key'])) {
            return response()->json([
                'error' => 'validation_error',
                'message' => 'An avatar provider API key is required when saving avatar provider settings for the first time.',
            ], 422);
        }

        $data = [
            'provider' => $validated['provider'] ?? $existing?->provider ?? AvatarProviderSetting::PROVIDER_HEYGEN,
        ];
        if (! empty($validated['api_key'])) {
            $data['api_key'] = $validated['api_key'];
        }

        if ($existing === null) {
            $settings = AvatarProviderSetting::create(array_merge(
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
     * POST /api/v1/settings/avatar-provider/test — prove the saved
     * key works before the user registers an avatar: one real
     * provider request (list avatars). Any failure returns the
     * real outcome (401 = bad key, unreachable = network) — never
     * a fake "OK". The key value never appears in the response or
     * the logs.
     */
    public function test(Request $request)
    {
        $settings = AvatarProviderSetting::where('user_id', $request->user()->id)->first();
        if ($settings === null || empty($settings->api_key)) {
            return response()->json([
                'ok' => false,
                'message' => 'No avatar provider API key saved yet — save one first, then test.',
            ], 422);
        }

        [$method, $url, $headers] = self::verifyRequest($settings->provider, $settings->api_key);

        try {
            $response = Http::withHeaders($headers)->timeout(15)->$method($url);
        } catch (\Throwable $e) {
            return response()->json([
                'ok' => false,
                'message' => 'Could not reach the avatar provider: '.$e->getMessage(),
            ], 422);
        }

        if ($response->status() === 401) {
            return response()->json([
                'ok' => false,
                'message' => 'The avatar provider rejected the saved key (401) — check the key and save it again.',
            ], 422);
        }
        if (! $response->successful()) {
            return response()->json([
                'ok' => false,
                'message' => "The avatar provider returned HTTP {$response->status()} — the key could not be verified.",
            ], 422);
        }

        return response()->json([
            'ok' => true,
            'message' => 'Connected to the avatar provider — the key works.',
        ]);
    }
}
