<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\PushSubscription;
use App\Support\PushDispatcher;
use Illuminate\Http\Request;

/**
 * Web Push notifications (2026-12-02): the browser's own
 * subscriptions, per user. The browser subscribes through its
 * service worker (pushManager.subscribe with the VAPID public
 * key) and hands the endpoint + encryption keys to this
 * controller; the server then pushes to those endpoints when the
 * user's jobs change state.
 *
 * Only the endpoint + label + date are ever returned — the
 * encryption keys (p256dh/auth) are write-only. Every route is
 * scoped to the signed-in user: another user's subscription is
 * invisible (404 on read/delete) and can never be deleted or
 * listed from here.
 */
class PushSubscriptionController extends Controller
{
    /**
     * GET /api/v1/push/vapid-public-key — the key the browser needs
     * to subscribe. 503 when the server has no VAPID keys yet, so
     * the UI can honestly say "not configured" instead of failing
     * silently in the browser.
     */
    public function publicKey()
    {
        $key = PushDispatcher::publicKey();
        if ($key === null) {
            return response()->json([
                'error' => 'vapid_not_configured',
                'message' => 'Push notifications are not configured on this server yet.',
            ], 503);
        }

        return response()->json(['public_key' => $key]);
    }

    /** GET /api/v1/push/subscriptions — mine, newest first. */
    public function index(Request $request)
    {
        $subscriptions = PushSubscription::where('user_id', $request->user()->id)
            ->orderByDesc('created_at')
            ->get()
            ->map(fn (PushSubscription $s) => $s->toUserArray())
            ->all();

        return response()->json(['subscriptions' => $subscriptions]);
    }

    /**
     * POST /api/v1/push/subscriptions — subscribe this browser.
     * Upserts on (user, endpoint): re-subscribing the same browser
     * updates the keys/label instead of creating a duplicate row.
     */
    public function store(Request $request)
    {
        $validated = $request->validate([
            'endpoint' => ['required', 'string', 'max:2000', 'url'],
            'keys' => ['required', 'array'],
            'keys.p256dh' => ['required', 'string', 'max:255'],
            'keys.auth' => ['required', 'string', 'max:255'],
            'label' => ['nullable', 'string', 'max:100'],
        ]);

        $subscription = PushSubscription::updateOrCreate(
            [
                'user_id' => $request->user()->id,
                'endpoint' => $validated['endpoint'],
            ],
            [
                'p256dh' => $validated['keys']['p256dh'],
                'auth' => $validated['keys']['auth'],
                'label' => $validated['label'] ?? null,
                'user_agent' => mb_substr((string) $request->userAgent(), 0, 255),
            ],
        );

        return response()->json(
            ['subscription' => $subscription->toUserArray()],
            $subscription->wasRecentlyCreated ? 201 : 200,
        );
    }

    /**
     * POST /api/v1/push/subscriptions/unsubscribe — remove this
     * browser's subscription by endpoint. 404 when it is not mine
     * (or not there at all) — the browser state and the server
     * state can drift, and that is not an error for the caller.
     */
    public function unsubscribe(Request $request)
    {
        $validated = $request->validate([
            'endpoint' => ['required', 'string', 'max:2000', 'url'],
        ]);

        $deleted = PushSubscription::where('user_id', $request->user()->id)
            ->where('endpoint', $validated['endpoint'])
            ->delete();

        if ($deleted === 0) {
            return response()->json([
                'error' => 'not_found',
                'message' => 'No push subscription for this browser.',
            ], 404);
        }

        return response()->json(['unsubscribed' => true]);
    }

    /** DELETE /api/v1/push/subscriptions/{id} — remove one of mine. */
    public function destroy(Request $request, PushSubscription $subscription)
    {
        if ($subscription->user_id !== $request->user()->id) {
            return response()->json([
                'error' => 'not_found',
                'message' => 'Push subscription not found.',
            ], 404);
        }

        $subscription->delete();

        return response()->json(['deleted' => true]);
    }
}
