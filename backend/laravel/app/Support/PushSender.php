<?php

namespace App\Support;

use Minishlink\WebPush\Subscription;
use Minishlink\WebPush\WebPush;

/**
 * Web Push notifications (2026-12-02): the thin seam around
 * minishlink/web-push that actually talks to a push service.
 *
 * Kept separate from PushDispatcher on purpose: tests bind a fake
 * PushSender into the container (it records what would be sent and
 * returns canned outcomes) instead of hitting a real push service,
 * and the end-to-end encryption proof (see the push-proof notes)
 * exercises this exact class against a local capturing endpoint.
 *
 * The return is a plain array so callers never depend on the
 * library's report object: success = the push service accepted
 * the message (201/200), expired = the subscription is dead
 * (410/404 — the caller prunes it), reason = the library's
 * human-readable failure reason for the log.
 */
class PushSender
{
    /**
     * @param  array{subject: string, publicKey: string, privateKey: string}  $vapid
     * @return array{success: bool, expired: bool, reason: string|null}
     */
    public function send(
        string $endpoint,
        string $p256dh,
        string $auth,
        string $payload,
        array $vapid,
    ): array {
        $webPush = new WebPush(['VAPID' => $vapid]);
        // RFC 8291 (aes128gcm) explicitly: the library's default is
        // the legacy aesgcm draft, which modern push services still
        // accept but RFC 8291 supersedes. aes128gcm carries the
        // encryption parameters in the body header and VAPID in the
        // Authorization header — no Crypto-Key header, which is
        // correct for this encoding.
        $subscription = Subscription::create([
            'endpoint' => $endpoint,
            'keys' => [
                'p256dh' => $p256dh,
                'auth' => $auth,
            ],
            'contentEncoding' => 'aes128gcm',
        ]);

        // Urgency high: a job notification is time-sensitive (the
        // user asked to be told the moment clips are ready). TTL one
        // day: a "ready" push delivered a week late is noise, not
        // news. The payload is encrypted (RFC 8291 aes128gcm) by the
        // library — the push service only ever sees ciphertext.
        $report = $webPush->sendOneNotification($subscription, $payload, [
            'TTL' => 86400,
            'urgency' => 'high',
        ]);

        return [
            'success' => $report->isSuccess(),
            'expired' => $report->isSubscriptionExpired(),
            'reason' => $report->isSuccess() ? null : $report->getReason(),
        ];
    }
}
