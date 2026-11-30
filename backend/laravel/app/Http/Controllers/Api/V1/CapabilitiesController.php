<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\AvatarProviderSetting;
use App\Support\ServerCapabilities;
use Illuminate\Http\Request;

/**
 * Batch 23 (2026-11-30): GET /api/v1/capabilities — honest
 * server capability flags the web UI reads before offering a
 * feature (see App\Support\ServerCapabilities for the evidence
 * behind each flag). The avatar `configured` flags are per user:
 * true only when THIS user has a provider key saved.
 */
class CapabilitiesController extends Controller
{
    public function show(Request $request)
    {
        $payload = ServerCapabilities::all();

        $settings = AvatarProviderSetting::where('user_id', $request->user()->id)->first();
        $configuredProvider = ($settings !== null && ! empty($settings->api_key))
            ? $settings->provider
            : null;

        foreach ($payload['avatar_providers'] as &$provider) {
            $provider['configured'] = $configuredProvider === $provider['id'];
        }
        unset($provider);

        return response()->json($payload);
    }
}
