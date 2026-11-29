<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\StockFootageSetting;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Http;

/**
 * Batch 19 (2026-11-29): the user's free Pexels API key for B-roll
 * stock footage.
 *
 * - GET /api/v1/stock-footage — whether a key is saved (never the
 *   key itself) + whether B-roll is enabled for this user.
 * - PATCH /api/v1/stock-footage — save the key. The key is stored
 *   ENCRYPTED (model cast) and never returned or logged.
 * - POST /api/v1/stock-footage/test — actually calls the Pexels
 *   search API with the saved key (one tiny query) and reports the
 *   real outcome: a bad key returns 401 here, never a fake "OK".
 *   No key is ever sent anywhere except api.pexels.com.
 */
class StockFootageController extends Controller
{
    public const PEXELS_SEARCH_URL = 'https://api.pexels.com/videos/search';

    public function show(Request $request)
    {
        $settings = StockFootageSetting::where('user_id', $request->user()->id)->first();

        return response()->json([
            'stock_footage' => $settings === null ? null : $settings->toUserArray(),
        ]);
    }

    public function update(Request $request)
    {
        $validated = $request->validate([
            // A Pexels API key is a 56-char token; the max is headroom,
            // not a format promise — a wrong-length key fails the test
            // call honestly instead of a 422 here.
            'api_key' => ['nullable', 'string', 'max:255'],
            'enabled' => ['sometimes', 'boolean'],
        ]);

        $user = $request->user();
        $existing = StockFootageSetting::where('user_id', $user->id)->first();

        if ($existing === null && empty($validated['api_key'])) {
            return response()->json([
                'error' => 'validation_error',
                'message' => 'A Pexels API key is required when saving stock footage for the first time.',
            ], 422);
        }

        $data = [
            'enabled' => $validated['enabled'] ?? $existing?->enabled ?? false,
        ];
        if (! empty($validated['api_key'])) {
            $data['api_key'] = $validated['api_key'];
        }

        if ($existing === null) {
            $settings = StockFootageSetting::create(array_merge(
                ['user_id' => $user->id],
                $data
            ));
        } else {
            $existing->update($data);
            $settings = $existing->fresh();
        }

        return response()->json(['stock_footage' => $settings->toUserArray()]);
    }

    /**
     * POST /api/v1/stock-footage/test — prove the saved key works
     * before the user turns B-roll on: one real Pexels search. Any
     * failure returns the real outcome (401 = bad key, unreachable
     * = network) — never a fake "OK". The key value never appears
     * in the response or the logs.
     */
    public function test(Request $request)
    {
        $settings = StockFootageSetting::where('user_id', $request->user()->id)->first();
        if ($settings === null || empty($settings->api_key)) {
            return response()->json([
                'ok' => false,
                'message' => 'No Pexels API key saved yet — save one first, then test.',
            ], 422);
        }

        try {
            $response = Http::withHeaders([
                'Authorization' => $settings->api_key,
            ])->timeout(15)->get(self::PEXELS_SEARCH_URL, [
                'query' => 'nature',
                'per_page' => 1,
            ]);
        } catch (\Throwable $e) {
            return response()->json([
                'ok' => false,
                'message' => 'Could not reach Pexels: '.$e->getMessage(),
            ], 422);
        }

        if ($response->status() === 401) {
            return response()->json([
                'ok' => false,
                'message' => 'Pexels rejected the saved key (401) — check the key and save it again.',
            ], 422);
        }
        if (! $response->successful()) {
            return response()->json([
                'ok' => false,
                'message' => "Pexels returned HTTP {$response->status()} — the key could not be verified.",
            ], 422);
        }

        $total = $response->json('total_results');

        return response()->json([
            'ok' => true,
            'message' => $total !== null
                ? "Connected to Pexels — the key works ({$total} results for a test search)."
                : 'Connected to Pexels — the key works.',
        ]);
    }
}
