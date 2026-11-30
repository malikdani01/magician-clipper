<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\Avatar;
use App\Models\AvatarProviderSetting;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

/**
 * Batch 23 (2026-11-30): the user's AI avatars / digital twins
 * (talking-head presenters).
 *
 * - GET /api/v1/avatars — the user's avatars (owner-scoped).
 * - POST /api/v1/avatars — register an avatar from a provider
 *   (name + provider + the provider's avatar id). No provider
 *   call is made here: no avatar provider is wired up yet, and a
 *   row is just a registration — the worker looks the avatar +
 *   key up per job and renders normally with an honest note when
 *   no provider is configured. No fake human presenter, ever.
 * - DELETE /api/v1/avatars/{id} — owner only; another user's id
 *   is a 404, never a 403 leak.
 * - GET /api/v1/avatars/options — the provider list + what each
 *   offers + whether a key is configured for it.
 */
class AvatarController extends Controller
{
    public function index(Request $request)
    {
        $avatars = Avatar::where('user_id', $request->user()->id)
            ->orderBy('created_at', 'desc')
            ->get()
            ->map(fn (Avatar $avatar) => $avatar->toUserArray())
            ->all();

        return response()->json(['avatars' => $avatars]);
    }

    public function options(Request $request)
    {
        $settings = AvatarProviderSetting::where('user_id', $request->user()->id)->first();
        $configuredProvider = ($settings !== null && ! empty($settings->api_key))
            ? $settings->provider
            : null;

        $providers = array_map(fn (string $provider) => [
            'id' => $provider,
            'label' => match ($provider) {
                Avatar::PROVIDER_HEYGEN => 'HeyGen',
                Avatar::PROVIDER_DID => 'D-ID',
                Avatar::PROVIDER_SYNTHESIA => 'Synthesia',
                default => $provider,
            },
            'capabilities' => Avatar::PROVIDER_CAPABILITIES[$provider] ?? [],
            // A capability listed here is what the provider OFFERS —
            // `configured` is whether THIS user has a key saved for
            // it, which is what actually gates a render.
            'configured' => $configuredProvider === $provider,
        ], Avatar::PROVIDERS);

        return response()->json(['providers' => $providers]);
    }

    public function store(Request $request)
    {
        $validated = $request->validate([
            'name' => ['required', 'string', 'max:100'],
            'provider' => ['required', 'string', Rule::in(Avatar::PROVIDERS)],
            'provider_avatar_id' => ['sometimes', 'nullable', 'string', 'max:200'],
            'preview_image_url' => ['sometimes', 'nullable', 'url', 'max:500'],
            'settings' => ['sometimes', 'nullable', 'array'],
        ]);

        $avatar = Avatar::create([
            'user_id' => $request->user()->id,
            'name' => $validated['name'],
            'provider' => $validated['provider'],
            'provider_avatar_id' => $validated['provider_avatar_id'] ?? null,
            'preview_image_url' => $validated['preview_image_url'] ?? null,
            'settings' => $validated['settings'] ?? null,
        ]);

        return response()->json(['avatar' => $avatar->toUserArray()], 201);
    }

    public function destroy(Request $request, Avatar $avatar)
    {
        if ($avatar->user_id !== $request->user()->id) {
            return response()->json([
                'error' => 'not_found',
                'message' => 'Avatar not found.',
            ], 404);
        }

        $avatar->delete();

        return response()->json(['ok' => true]);
    }
}
