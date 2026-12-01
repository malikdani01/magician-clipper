<?php

namespace App\Support;

use App\Http\Controllers\Api\V1\ClipShareController;
use App\Models\Clip;
use App\Models\ClipShareLink;
use App\Models\ConnectedAccount;
use App\Models\PlatformAppSetting;
use App\Models\ScheduledPost;
use App\Support\PlatformSettings;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Support\Facades\Http;

/**
 * Batch 26 (2026-12-01): the real post-now attempt for a
 * scheduled post — TikTok Content Posting API + Instagram Graph
 * API (media container + publish). The call is GATED at every
 * step and every failure is returned honestly, never papered
 * over: no connected account → account_not_connected; no
 * developer-app credentials → app_not_configured; expired or
 * rejected token → token_expired (and the account row is flipped
 * so the page shows it); any platform rejection → post_failed
 * with the platform's exact message; a network failure reaching
 * the platform (proxy timeout, DNS, connection reset) →
 * post_failed with the exact transport error — never a 500.
 *
 * The clip reaches the platform as a PULL_FROM_URL video: the
 * service reuses (or mints, only once the gates pass) the clip's
 * own signed share link — the same one-clip public URL as Batch
 * 24, default expiry. No share link is minted when a gate fails.
 *
 * TikTok success means the platform ACCEPTED the publish request
 * (publish_id returned; TikTok finishes the publish
 * asynchronously). Instagram success is the synchronous
 * media_publish id — the reel is live. Both ids are returned as
 * the post reference.
 *
 * Privacy: Post now is an explicit user action, so the clip goes
 * out PUBLIC_TO_EVERYONE on TikTok (the only way "Post now"
 * means anything) — the button copy says so.
 */
class PlatformPosting
{
    public const ERROR_ACCOUNT_NOT_CONNECTED = 'account_not_connected';
    public const ERROR_APP_NOT_CONFIGURED = 'app_not_configured';
    public const ERROR_TOKEN_EXPIRED = 'token_expired';
    public const ERROR_CLIP_NOT_READY = 'clip_not_ready';
    public const ERROR_CLIP_FILE_MISSING = 'clip_file_missing';
    public const ERROR_POST_FAILED = 'post_failed';

    private const TIKTOK_PUBLISH_INIT_URL = 'https://open.tiktokapis.com/v2/post/publish/video/init/';
    private const INSTAGRAM_GRAPH_BASE = 'https://graph.instagram.com';

    /**
     * Attempt the post. Never throws for a platform-side failure —
     * the outcome array is the record (the caller flips the row's
     * status from it). That includes transport failures: a
     * ConnectionException reaching the platform comes back as a
     * post_failed outcome with the exact error, never a 500.
     * Returns:
     * ['ok' => bool, 'reference' => ?string, 'error' => ?string,
     *  'message' => string]
     */
    public static function attempt(ScheduledPost $post, ConnectedAccount $account): array
    {
        $clip = $post->clip;
        if ($clip === null || $clip->status !== Clip::STATUS_READY) {
            return self::fail(
                self::ERROR_CLIP_NOT_READY,
                'Only a Ready clip can be posted.',
            );
        }
        if ($clip->output_path === null || ! self::clipFileExists($clip)) {
            return self::fail(
                self::ERROR_CLIP_FILE_MISSING,
                'This clip has no rendered file to post (it was removed when the server restarted).',
            );
        }

        if ($account->platform !== $post->platform) {
            return self::fail(
                self::ERROR_ACCOUNT_NOT_CONNECTED,
                'The selected account is for '.ConnectedAccount::label($account->platform)
                    .' — pick a '.ConnectedAccount::label($post->platform).' account for this post.',
            );
        }
        if (! $account->tokenUsable()) {
            if ($account->status === ConnectedAccount::STATUS_CONNECTED
                && $account->token_expires_at !== null
                && $account->token_expires_at->isPast()
            ) {
                $account->status = ConnectedAccount::STATUS_TOKEN_EXPIRED;
                $account->last_error = 'The saved token passed its expiry time — reconnect the account.';
                $account->save();
            }

            return self::fail(
                self::ERROR_ACCOUNT_NOT_CONNECTED,
                'No usable '.ConnectedAccount::label($post->platform)
                    .' account is connected — connect one on the Connected Accounts page first.',
            );
        }

        $appSetting = PlatformAppSetting::where('user_id', $post->user_id)
            ->where('platform', $post->platform)
            ->first();
        if ($appSetting === null || ! $appSetting->isConfigured()) {
            return self::fail(
                self::ERROR_APP_NOT_CONFIGURED,
                'The '.ConnectedAccount::label($post->platform)
                    .' developer app is not configured yet — save its Client ID + Client Secret on the Connected Accounts page first.',
            );
        }

        // All gates passed — only now mint (or reuse) the clip's
        // public share URL for the platform to pull from.
        $videoUrl = self::publicVideoUrl($clip);

        try {
            return $post->platform === ConnectedAccount::PLATFORM_TIKTOK
                ? self::postToTikTok($account, $videoUrl, self::captionFor($post, $clip))
                : self::postToInstagram($account, $videoUrl, self::captionFor($post, $clip));
        } catch (ConnectionException $e) {
            // The platform was unreachable (proxy timeout, DNS,
            // connection reset): an honest failure on the row, not
            // a 500 — the user can retry Post now.
            return self::fail(
                self::ERROR_POST_FAILED,
                ConnectedAccount::label($post->platform)
                    .' could not be reached: '.$e->getMessage(),
            );
        }
    }

    private static function clipFileExists(Clip $clip): bool
    {
        return MediaStorage::disk($clip->disk ?? MediaStorage::DISK_LOCAL, $clip->job?->user)
            ->exists($clip->output_path);
    }

    /**
     * The clip's public URL: reuse a still-valid share link when
     * one exists (its plaintext token is reconstructed from its
     * expiry — the token is a pure function of clip + expiry +
     * APP_KEY), else mint a fresh one at the platform default
     * expiry. Only called after every gate has passed, so a
     * refused attempt never mints a link.
     */
    private static function publicVideoUrl(Clip $clip): string
    {
        $existing = ClipShareLink::where('clip_id', $clip->id)
            ->orderByDesc('id')
            ->get()
            ->first(fn (ClipShareLink $link) => ! $link->isRevoked() && ! $link->isExpired());

        if ($existing !== null && $existing->expires_at !== null) {
            return url('/api/v1/s/'.ClipShareController::mintTokenForExpiry($clip, $existing->expires_at));
        }

        $days = (int) PlatformSettings::worker('share_link_default_expiry_days');

        [$token, $expiresAt] = ClipShareController::mintToken($clip, $days);
        ClipShareLink::create([
            'clip_id' => $clip->id,
            'token_hash' => hash('sha256', $token),
            'expires_at' => $expiresAt,
            'created_by' => $clip->job?->user_id,
        ]);

        return url("/api/v1/s/{$token}");
    }

    private static function captionFor(ScheduledPost $post, Clip $clip): string
    {
        $caption = $clip->title ?? $clip->job?->title ?? 'Magician Clipper';

        return mb_substr(trim((string) $caption), 0, 2000);
    }

    /** TikTok Content Posting API — video init with PULL_FROM_URL. */
    private static function postToTikTok(
        ConnectedAccount $account,
        string $videoUrl,
        string $caption,
    ): array {
        $response = Http::withToken((string) $account->access_token)
            ->timeout(30)
            ->post(self::TIKTOK_PUBLISH_INIT_URL, [
                'post_info' => [
                    'title' => $caption,
                    'privacy_level' => 'PUBLIC_TO_EVERYONE',
                    'disable_duplicate' => false,
                    'disable_stitch' => false,
                    'disable_comment' => false,
                ],
                'source_info' => [
                    'source' => 'PULL_FROM_URL',
                    'video_url' => $videoUrl,
                ],
            ]);

        $body = $response->json() ?? [];
        $error = $body['error'] ?? null;
        if ($response->successful() && is_array($error) && ($error['code'] ?? '') === 'ok') {
            $publishId = $body['data']['publish_id'] ?? null;
            if (is_string($publishId) && $publishId !== '') {
                return [
                    'ok' => true,
                    'reference' => $publishId,
                    'error' => null,
                    'message' => 'TikTok accepted the publish request (publish id '.$publishId.').',
                ];
            }
        }

        // A 401 from TikTok means the token is dead — flip the
        // account so the page shows "Token expired" honestly.
        if ($response->status() === 401) {
            $account->status = ConnectedAccount::STATUS_TOKEN_EXPIRED;
            $account->last_error = 'TikTok rejected the saved token — reconnect the account.';
            $account->save();

            return self::fail(
                self::ERROR_TOKEN_EXPIRED,
                'TikTok rejected the saved token — reconnect the account on the Connected Accounts page.',
            );
        }

        $message = is_array($error) && ! empty($error['message'])
            ? (string) $error['message']
            : 'TikTok did not accept the publish request (HTTP '.$response->status().').';

        return self::fail(self::ERROR_POST_FAILED, $message);
    }

    /** Instagram Graph API — media container, then publish. */
    private static function postToInstagram(
        ConnectedAccount $account,
        string $videoUrl,
        string $caption,
    ): array {
        $igUserId = (string) $account->platform_user_id;
        if ($igUserId === '') {
            return self::fail(
                self::ERROR_POST_FAILED,
                'The connected Instagram account has no Instagram user id — reconnect the account.',
            );
        }

        $container = Http::timeout(30)->post(
            self::INSTAGRAM_GRAPH_BASE.'/'.$igUserId.'/media',
            [
                'video_url' => $videoUrl,
                'caption' => $caption,
                'media_type' => 'REELS',
                'access_token' => (string) $account->access_token,
            ],
        );
        $containerBody = $container->json() ?? [];
        $creationId = $containerBody['id'] ?? null;
        if (! $container->successful() || ! is_string($creationId) || $creationId === '') {
            return self::instagramFailure($account, $container);
        }

        $publish = Http::timeout(30)->post(
            self::INSTAGRAM_GRAPH_BASE.'/'.$igUserId.'/media_publish',
            [
                'creation_id' => $creationId,
                'access_token' => (string) $account->access_token,
            ],
        );
        $publishBody = $publish->json() ?? [];
        $mediaId = $publishBody['id'] ?? null;
        if (! $publish->successful() || ! is_string($mediaId) || $mediaId === '') {
            return self::instagramFailure($account, $publish);
        }

        return [
            'ok' => true,
            'reference' => $mediaId,
            'error' => null,
            'message' => 'Instagram published the reel (media id '.$mediaId.').',
        ];
    }

    private static function instagramFailure(
        ConnectedAccount $account,
        \Illuminate\Http\Client\Response $response,
    ): array {
        $body = $response->json() ?? [];
        $graphError = $body['error'] ?? null;
        // Graph error 190 (OAuthException) = the token is dead.
        if (is_array($graphError) && (int) ($graphError['code'] ?? 0) === 190) {
            $account->status = ConnectedAccount::STATUS_TOKEN_EXPIRED;
            $account->last_error = 'Instagram rejected the saved token — reconnect the account.';
            $account->save();

            return self::fail(
                self::ERROR_TOKEN_EXPIRED,
                'Instagram rejected the saved token — reconnect the account on the Connected Accounts page.',
            );
        }

        $message = is_array($graphError) && ! empty($graphError['message'])
            ? (string) $graphError['message']
            : 'Instagram did not accept the post (HTTP '.$response->status().').';

        return self::fail(self::ERROR_POST_FAILED, $message);
    }

    private static function fail(string $error, string $message): array
    {
        return [
            'ok' => false,
            'reference' => null,
            'error' => $error,
            'message' => $message,
        ];
    }
}
