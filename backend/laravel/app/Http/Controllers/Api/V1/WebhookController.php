<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\WebhookSubscription;
use App\Support\WebhookDispatcher;
use Illuminate\Http\Request;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

/**
 * Batch 20 (2026-11-29): webhook subscription management
 * (Settings → Webhooks).
 *
 * - POST creates a subscription + a random HMAC secret. The secret
 *   is returned EXACTLY ONCE (it signs every delivery); afterwards
 *   only "secret saved" is shown.
 * - The URL must be https (http is allowed only for loopback hosts,
 *   for local testing) — the Clipper will POST real job data there.
 * - GET /webhooks/{id}/deliveries is the honest audit trail: one
 *   row per attempt, real HTTP status or real error, never a
 *   claimed success.
 */
class WebhookController extends Controller
{
    private function ownSubscription(Request $request, int $id): ?WebhookSubscription
    {
        return WebhookSubscription::where('user_id', $request->user()->id)
            ->where('id', $id)
            ->first();
    }

    /** GET /api/v1/webhooks — my subscriptions (never their secrets). */
    public function index(Request $request)
    {
        $subs = WebhookSubscription::where('user_id', $request->user()->id)
            ->orderByDesc('id')
            ->get()
            ->map(fn ($sub) => $sub->toUserArray())
            ->all();

        return response()->json(['webhooks' => $subs]);
    }

    /** POST /api/v1/webhooks — create; the secret is returned once. */
    public function store(Request $request)
    {
        $validated = $request->validate([
            'url' => ['required', 'string', 'max:2048', function ($attribute, $value, $fail) {
                $parts = parse_url($value);
                if ($parts === false || ! isset($parts['scheme'], $parts['host'])) {
                    $fail('The webhook URL must be a valid URL.');

                    return;
                }
                $scheme = strtolower($parts['scheme']);
                $host = strtolower($parts['host']);
                $loopback = in_array($host, ['localhost', '127.0.0.1', '::1'], true);
                if ($scheme === 'https') {
                    return;
                }
                if ($scheme === 'http' && $loopback) {
                    return;
                }
                $fail('The webhook URL must use https (http is allowed only for localhost).');
            }],
            'events' => ['required', 'array', 'min:1'],
            'events.*' => ['string', Rule::in(WebhookDispatcher::EVENTS)],
            'active' => ['sometimes', 'boolean'],
        ]);

        $secret = Str::random(48);
        $sub = WebhookSubscription::create([
            'user_id' => $request->user()->id,
            'url' => $validated['url'],
            'events' => array_values(array_unique($validated['events'])),
            'secret' => $secret,
            'active' => $validated['active'] ?? true,
        ]);

        return response()->json([
            'webhook' => $sub->toUserArray(),
            // Shown exactly once — it signs every delivery.
            'secret' => $secret,
            'message' => 'Copy the signing secret now — it will not be shown again.',
        ], 201);
    }

    /** PATCH /api/v1/webhooks/{id} — URL, events or active flag. */
    public function update(Request $request, int $id)
    {
        $sub = $this->ownSubscription($request, $id);
        if ($sub === null) {
            return response()->json([
                'error' => 'not_found',
                'message' => 'No such webhook subscription.',
            ], 404);
        }

        $validated = $request->validate([
            'url' => ['sometimes', 'string', 'max:2048', 'url'],
            'events' => ['sometimes', 'array', 'min:1'],
            'events.*' => ['string', Rule::in(WebhookDispatcher::EVENTS)],
            'active' => ['sometimes', 'boolean'],
        ]);

        $sub->update($validated);

        return response()->json(['webhook' => $sub->fresh()->toUserArray()]);
    }

    /** DELETE /api/v1/webhooks/{id}. */
    public function destroy(Request $request, int $id)
    {
        $sub = $this->ownSubscription($request, $id);
        if ($sub === null) {
            return response()->json([
                'error' => 'not_found',
                'message' => 'No such webhook subscription.',
            ], 404);
        }

        $sub->delete();

        return response()->json(['deleted' => true]);
    }

    /** GET /api/v1/webhooks/{id}/deliveries — the delivery log. */
    public function deliveries(Request $request, int $id)
    {
        $sub = $this->ownSubscription($request, $id);
        if ($sub === null) {
            return response()->json([
                'error' => 'not_found',
                'message' => 'No such webhook subscription.',
            ], 404);
        }

        $deliveries = $sub->deliveries()->paginate(20);

        return response()->json($deliveries);
    }
}
