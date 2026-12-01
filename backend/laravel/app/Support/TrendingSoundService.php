<?php

namespace App\Support;

use App\Models\TrendingSound;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;

/**
 * Batch 25 (2026-12-01): TikTok trending sounds.
 *
 * The list comes from ONE live source — TikTok's own trending-music
 * feed (the web discover/music endpoint, called with the web app's
 * parameters). Rows are cached in trending_sounds for 6 hours; a
 * stale cache is never served as "trending".
 *
 * HONEST LIMIT (verified 2026-12-01 from this server): TikTok's
 * trending feed answers "missing required fields" without a signed
 * web session (msToken / X-Bogus signing), so the live fetch fails
 * here and list() returns available:false with the exact upstream
 * reason instead of a fake list. The fetch code is a genuine
 * attempt at the real endpoint — when the feed answers (another
 * host, or a future session), the same code parses and caches it
 * with no change. A failed fetch is negative-cached for 15 minutes
 * so the UI never hammers TikTok.
 */
class TrendingSoundService
{
    public const CACHE_TTL_HOURS = 6;

    public const NEGATIVE_CACHE_MINUTES = 15;

    public const MAX_ITEMS = 20;

    private const DISCOVER_URL = 'https://www.tiktok.com/api/discover/music/';

    /**
     * The trending list, or the honest unavailable answer.
     * ['available' => bool, 'items' => [...], 'fetched_at' => ?string, 'source' => 'tiktok', 'reason' => ?string]
     */
    public static function list(): array
    {
        $fresh = TrendingSound::query()
            ->where('fetched_at', '>=', now()->subHours(self::CACHE_TTL_HOURS))
            ->orderByDesc('video_count')
            ->orderBy('id')
            ->limit(self::MAX_ITEMS)
            ->get();

        if ($fresh->isNotEmpty()) {
            return [
                'available' => true,
                'items' => $fresh->map(fn ($s) => $s->toUserArray())->all(),
                'fetched_at' => $fresh->max('fetched_at')?->toIso8601String(),
                'source' => 'tiktok',
                'reason' => null,
            ];
        }

        $negative = Cache::get('trending_sounds_unavailable');
        if (is_string($negative) && $negative !== '') {
            return [
                'available' => false,
                'items' => [],
                'fetched_at' => null,
                'source' => 'tiktok',
                'reason' => $negative,
            ];
        }

        return self::refresh();
    }

    /** Force a live fetch now (the list endpoint calls this when the cache is stale). */
    public static function refresh(): array
    {
        $result = self::fetchLive();

        if (! $result['ok']) {
            Cache::put(
                'trending_sounds_unavailable',
                $result['reason'],
                now()->addMinutes(self::NEGATIVE_CACHE_MINUTES)
            );

            return [
                'available' => false,
                'items' => [],
                'fetched_at' => null,
                'source' => 'tiktok',
                'reason' => $result['reason'],
            ];
        }

        Cache::forget('trending_sounds_unavailable');
        TrendingSound::query()->delete();
        $now = now();
        foreach ($result['items'] as $item) {
            TrendingSound::create(array_merge($item, [
                'source' => 'tiktok',
                'fetched_at' => $now,
            ]));
        }

        $fresh = TrendingSound::query()
            ->orderByDesc('video_count')
            ->orderBy('id')
            ->limit(self::MAX_ITEMS)
            ->get();

        return [
            'available' => true,
            'items' => $fresh->map(fn ($s) => $s->toUserArray())->all(),
            'fetched_at' => $now->toIso8601String(),
            'source' => 'tiktok',
            'reason' => null,
        ];
    }

    /**
     * One live attempt at TikTok's trending-music feed.
     * Returns ['ok' => bool, 'items' => [...], 'reason' => ?string].
     * The parser is defensive about the payload shape (flat items
     * or music_info-nested ones) because the feed's exact shape
     * cannot be observed while it refuses unsigned sessions — an
     * item only counts when it has a real title and a playable
     * https audio URL; anything else is dropped, never guessed.
     */
    public static function fetchLive(): array
    {
        try {
            $response = Http::timeout(10)
                ->withHeaders(['User-Agent' => 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36'])
                ->get(self::DISCOVER_URL, [
                    'aid' => 1988,
                    'app_name' => 'tiktok_web',
                    'device_platform' => 'web_pc',
                    'count' => 20,
                    'cursor' => 0,
                    'region' => 'US',
                    'language' => 'en',
                ]);
        } catch (\Throwable $e) {
            return [
                'ok' => false,
                'items' => [],
                'reason' => 'TikTok trending feed could not be reached: '.$e->getMessage(),
            ];
        }

        if (! $response->successful()) {
            $detail = (string) ($response->json('status_msg')
                ?? $response->json('statusMsg')
                ?? '');
            $detail = $detail !== '' ? " ({$detail})" : '';

            return [
                'ok' => false,
                'items' => [],
                'reason' => "TikTok did not return trending music (HTTP {$response->status()}{$detail}) — the trending feed needs a signed TikTok web session.",
            ];
        }

        $items = self::parseMusicList($response->json('music_list') ?? []);
        if ($items === []) {
            return [
                'ok' => false,
                'items' => [],
                'reason' => 'TikTok answered but returned no usable trending sounds (no title + playable audio URL in any item).',
            ];
        }

        return ['ok' => true, 'items' => $items, 'reason' => null];
    }

    /** Parse the feed's music_list into storable rows (see fetchLive for the honesty rules). */
    public static function parseMusicList(mixed $list): array
    {
        if (! is_array($list)) {
            return [];
        }

        $items = [];
        foreach ($list as $entry) {
            if (! is_array($entry)) {
                continue;
            }
            // Flat item, or nested under music_info (the web feed
            // has used both shapes across versions).
            $info = (isset($entry['music_info']) && is_array($entry['music_info']))
                ? array_merge($entry, $entry['music_info'])
                : $entry;

            $title = trim((string) ($info['title'] ?? ''));
            if ($title === '') {
                continue;
            }
            $playUrl = self::extractAudioUrl($info);
            if ($playUrl === null) {
                continue;
            }
            $author = trim((string) ($info['author'] ?? $info['artist'] ?? ''));
            $cover = self::extractCoverUrl($info);
            $videoCount = $info['video_count'] ?? $info['use_count'] ?? $info['videos_count'] ?? null;

            $items[] = [
                'music_id' => isset($info['id']) ? (string) $info['id'] : null,
                'title' => mb_substr($title, 0, 500),
                'author' => $author !== '' ? mb_substr($author, 0, 500) : null,
                'play_url' => $playUrl,
                'cover_url' => $cover,
                'video_count' => is_numeric($videoCount) ? (int) $videoCount : null,
            ];

            if (count($items) >= self::MAX_ITEMS) {
                break;
            }
        }

        return $items;
    }

    /** The playable audio URL from a feed item (string, {uri}, or {url_list: [...]}). */
    private static function extractAudioUrl(array $info): ?string
    {
        $candidates = [
            $info['play_url'] ?? null,
            $info['playUrl'] ?? null,
            $info['audio_url'] ?? null,
        ];
        foreach ($candidates as $candidate) {
            $url = self::stringFromUrlField($candidate);
            if ($url !== null) {
                return $url;
            }
        }

        return null;
    }

    private static function extractCoverUrl(array $info): ?string
    {
        $candidates = [
            $info['cover_url'] ?? null,
            $info['cover'] ?? null,
            $info['cover_large'] ?? null,
            $info['cover_medium'] ?? null,
        ];
        foreach ($candidates as $candidate) {
            $url = self::stringFromUrlField($candidate);
            if ($url !== null) {
                return $url;
            }
        }

        return null;
    }

    /** A URL field may be a plain string, {uri}, or {url_list: [first]}. */
    private static function stringFromUrlField(mixed $field): ?string
    {
        if (is_string($field) && str_starts_with($field, 'https://')) {
            return $field;
        }
        if (! is_array($field)) {
            return null;
        }
        if (isset($field['uri']) && is_string($field['uri'])
            && str_starts_with($field['uri'], 'https://')) {
            return $field['uri'];
        }
        $list = $field['url_list'] ?? null;
        if (is_array($list)) {
            foreach ($list as $url) {
                if (is_string($url) && str_starts_with($url, 'https://')) {
                    return $url;
                }
            }
        }

        return null;
    }
}
