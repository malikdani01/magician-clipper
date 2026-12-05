<?php

namespace App\Support;

use App\Http\Controllers\Api\V1\JobController;
use App\Models\ChannelWatch;
use App\Models\ChannelWatchDetection;
use App\Models\Notification;
use App\Models\ProcessingJob;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;

/**
 * Batch 25 (2026-12-01): channel watch.
 *
 * A watch polls a channel's PUBLIC feed and auto-creates a job when
 * a new video appears:
 * - YouTube: the public RSS feed
 *   (youtube.com/feeds/videos.xml?channel_id=...) — verified live
 *   from this server 2026-12-01. A @handle is resolved to its
 *   channel id from the channel page's og:url / externalId.
 * - TikTok: tikwm's video API for the profile URL — the same
 *   endpoint the SMM panel reads videos through. Verified
 *   2026-12-01: tikwm answers "Url parsing is failed" for profile
 *   URLs from this server, so TikTok detection is honestly
 *   reported unavailable (last_error) and never creates a job from
 *   a guess. The attempt still runs on every check, so it starts
 *   working by itself if tikwm ever answers profiles.
 *
 * HONEST LIMIT on the auto-jobs themselves: a job is only the
 * creation — the worker still downloads the source with yt-dlp,
 * and YouTube downloads are bot-blocked from this server (Batch
 * 24). A YouTube watch therefore detects + creates the job, and
 * the job then fails at the download step exactly like a manual
 * YouTube link job; the auto-job's note says so upfront. A file
 * upload of the same video works instead.
 *
 * Dedup is two-layer: last_seen_video_id only advances AFTER a
 * job was created, and the detections table has a unique
 * (watch_id, video_id) pair, so a second check for the same video
 * can never make a second job.
 */
class ChannelWatchService
{
    /** Minimum gap between two checks of the same watch (manual "Check now" included). */
    public const MANUAL_COOLDOWN_MINUTES = 5;

    /** tikwm's free tier allows 1 request/second — pause after every TikTok fetch. */
    private const TIKWM_PAUSE_MICROSECONDS = 1100000;

    /**
     * Parse a pasted channel URL into [platform, kind, ref] or null
     * when the URL is not a recognisable channel/profile link.
     * YouTube kinds: 'channel_id' (UC...), 'handle' (@name),
     * 'custom' (/c/name, /user/name). TikTok kinds: 'handle'.
     */
    public static function parseChannelUrl(string $url): ?array
    {
        $url = trim($url);
        if ($url === '') {
            return null;
        }
        // A bare channel id pasted on its own is accepted too.
        if (preg_match('/^UC[A-Za-z0-9_-]{10,}$/', $url)) {
            return ['platform' => 'youtube', 'kind' => 'channel_id', 'ref' => $url];
        }
        $parts = parse_url($url);
        if (! is_array($parts) || empty($parts['host'])) {
            return null;
        }
        $host = strtolower(preg_replace('/^www\./', '', $parts['host']));
        $path = trim((string) ($parts['path'] ?? ''), '/');

        if ($host === 'youtube.com' || $host === 'm.youtube.com') {
            if (preg_match('#^channel/(UC[A-Za-z0-9_-]{10,})$#', $path, $m)) {
                return ['platform' => 'youtube', 'kind' => 'channel_id', 'ref' => $m[1]];
            }
            if (preg_match('#^@([A-Za-z0-9._-]{2,})$#', $path, $m)) {
                return ['platform' => 'youtube', 'kind' => 'handle', 'ref' => '@'.$m[1]];
            }
            if (preg_match('#^[cu]/([A-Za-z0-9._-]{2,})$#', $path, $m)) {
                return ['platform' => 'youtube', 'kind' => 'custom', 'ref' => $m[1]];
            }

            return null;
        }

        if ($host === 'tiktok.com' || $host === 'm.tiktok.com') {
            if (preg_match('#^@([A-Za-z0-9._-]{2,})$#', $path, $m)) {
                return ['platform' => 'tiktok', 'kind' => 'handle', 'ref' => '@'.$m[1]];
            }

            return null;
        }

        return null;
    }

    /**
     * Resolve a pasted URL to [channel_ref, channel_title] for
     * storage. YouTube handles/custom names are resolved to the UC
     * channel id from the channel page (og:url / externalId);
     * a direct channel id needs no fetch. TikTok keeps the @handle
     * as the ref (tikwm looks it up by handle at check time).
     * Returns ['ok' => bool, 'channel_ref' => ?, 'channel_title' => ?, 'error' => ?string].
     */
    public static function resolveChannel(string $platform, string $url): array
    {
        $parsed = self::parseChannelUrl($url);
        if ($parsed === null || $parsed['platform'] !== $platform) {
            return [
                'ok' => false,
                'channel_ref' => null,
                'channel_title' => null,
                'error' => 'That is not a '.$platform.' channel link. Paste a youtube.com/@handle, youtube.com/channel/UC… or tiktok.com/@handle link.',
            ];
        }

        if ($platform === 'tiktok') {
            return [
                'ok' => true,
                'channel_ref' => $parsed['ref'],
                'channel_title' => $parsed['ref'],
                'error' => null,
            ];
        }

        if ($parsed['kind'] === 'channel_id') {
            return [
                'ok' => true,
                'channel_ref' => $parsed['ref'],
                'channel_title' => null,
                'error' => null,
            ];
        }

        // Handle / custom name: fetch the channel page once and read
        // the canonical channel id out of it (verified 2026-12-01:
        // og:url carries youtube.com/channel/UC… and the page also
        // carries "externalId":"UC…").
        try {
            $response = Http::timeout(10)
                ->withHeaders(['User-Agent' => 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36'])
                ->get('https://www.youtube.com/'.$parsed['ref']);
        } catch (\Throwable $e) {
            return [
                'ok' => false,
                'channel_ref' => null,
                'channel_title' => null,
                'error' => 'Could not open the YouTube channel page: '.$e->getMessage().' — paste the channel ID (UC…) instead.',
            ];
        }
        if (! $response->successful()) {
            return [
                'ok' => false,
                'channel_ref' => null,
                'channel_title' => null,
                'error' => "YouTube answered HTTP {$response->status()} for that channel — check the link, or paste the channel ID (UC…) instead.",
            ];
        }
        $html = $response->body();
        $channelId = null;
        if (preg_match('#youtube\.com/channel/(UC[A-Za-z0-9_-]{10,})#', $html, $m)) {
            $channelId = $m[1];
        } elseif (preg_match('#"externalId"\s*:\s*"(UC[A-Za-z0-9_-]{10,})"#', $html, $m)) {
            $channelId = $m[1];
        }
        if ($channelId === null) {
            return [
                'ok' => false,
                'channel_ref' => null,
                'channel_title' => null,
                'error' => 'YouTube did not reveal a channel ID for that link — paste the channel ID (UC…) instead.',
            ];
        }
        $title = null;
        if (preg_match('#<meta property="og:title" content="([^"]+)"#', $html, $m)) {
            $title = html_entity_decode($m[1], ENT_QUOTES | ENT_HTML5, 'UTF-8');
        }

        return [
            'ok' => true,
            'channel_ref' => $channelId,
            'channel_title' => $title,
            'error' => null,
        ];
    }

    /**
     * The channel's latest video, or the honest failure.
     * ['ok' => bool, 'video_id' => ?, 'video_url' => ?, 'video_title' => ?, 'error' => ?string]
     */
    public static function latestVideo(ChannelWatch $watch): array
    {
        return $watch->platform === 'youtube'
            ? self::latestYoutubeVideo($watch)
            : self::latestTiktokVideo($watch);
    }

    private static function latestYoutubeVideo(ChannelWatch $watch): array
    {
        $feedUrl = 'https://www.youtube.com/feeds/videos.xml?channel_id='.urlencode($watch->channel_ref);
        try {
            $response = Http::timeout(15)
                ->withHeaders(['User-Agent' => 'Mozilla/5.0'])
                ->get($feedUrl);
        } catch (\Throwable $e) {
            return ['ok' => false, 'video_id' => null, 'video_url' => null, 'video_title' => null, 'error' => 'YouTube RSS could not be reached: '.$e->getMessage()];
        }
        if (! $response->successful()) {
            return ['ok' => false, 'video_id' => null, 'video_url' => null, 'video_title' => null, 'error' => "YouTube RSS answered HTTP {$response->status()} — the channel feed is unavailable."];
        }

        $xml = @simplexml_load_string($response->body());
        if ($xml === false) {
            return ['ok' => false, 'video_id' => null, 'video_url' => null, 'video_title' => null, 'error' => 'YouTube RSS answered, but the feed was not valid XML.'];
        }
        $namespaces = $xml->getNamespaces(true);
        $ytNs = $namespaces['yt'] ?? 'http://www.youtube.com/xml/schemas/2015';
        $entries = $xml->entry ?? [];
        if (count($entries) === 0) {
            return ['ok' => false, 'video_id' => null, 'video_url' => null, 'video_title' => null, 'error' => 'The YouTube feed has no videos yet.'];
        }
        $first = $entries[0];
        $yt = $first->children($ytNs);
        $videoId = trim((string) ($yt->videoId ?? ''));
        $title = trim((string) ($first->title ?? ''));
        $link = '';
        foreach ($first->link as $linkNode) {
            $attrs = $linkNode->attributes();
            if ((string) ($attrs['rel'] ?? 'alternate') === 'alternate' && isset($attrs['href'])) {
                $link = (string) $attrs['href'];
                break;
            }
        }
        if ($videoId === '' || $link === '') {
            return ['ok' => false, 'video_id' => null, 'video_url' => null, 'video_title' => null, 'error' => 'The YouTube feed entry had no video id or link.'];
        }

        return [
            'ok' => true,
            'video_id' => $videoId,
            'video_url' => $link,
            'video_title' => $title !== '' ? $title : null,
            'error' => null,
        ];
    }

    private static function latestTiktokVideo(ChannelWatch $watch): array
    {
        $profileUrl = 'https://www.tiktok.com/'.$watch->channel_ref;
        try {
            $response = Http::timeout(15)
                ->withHeaders(['User-Agent' => 'Mozilla/5.0'])
                ->get('https://www.tikwm.com/api/?url='.urlencode($profileUrl));
        } catch (\Throwable $e) {
            return ['ok' => false, 'video_id' => null, 'video_url' => null, 'video_title' => null, 'error' => 'tikwm could not be reached: '.$e->getMessage()];
        } finally {
            // tikwm free tier: 1 request/second.
            usleep(self::TIKWM_PAUSE_MICROSECONDS);
        }
        $json = $response->json();
        if (! is_array($json)) {
            return ['ok' => false, 'video_id' => null, 'video_url' => null, 'video_title' => null, 'error' => 'tikwm answered, but the reply was not JSON.'];
        }
        if (($json['code'] ?? -1) !== 0) {
            $detail = (string) ($json['msg'] ?? '');

            return [
                'ok' => false,
                'video_id' => null,
                'video_url' => null,
                'video_title' => null,
                'error' => 'TikTok detection is unavailable from this server — tikwm does not answer profile lookups here'.($detail !== '' ? " (tikwm: {$detail})" : '').'. The watch stays on and retries on the next check.',
            ];
        }
        $videos = $json['data']['videos'] ?? $json['data']['video_list'] ?? null;
        if (! is_array($videos) || $videos === []) {
            return ['ok' => false, 'video_id' => null, 'video_url' => null, 'video_title' => null, 'error' => 'tikwm answered but listed no videos for this profile.'];
        }
        $first = $videos[0];
        if (! is_array($first)) {
            return ['ok' => false, 'video_id' => null, 'video_url' => null, 'video_title' => null, 'error' => 'tikwm answered but the first video entry was unreadable.'];
        }
        $videoId = (string) ($first['id'] ?? $first['video_id'] ?? '');
        if ($videoId === '') {
            return ['ok' => false, 'video_id' => null, 'video_url' => null, 'video_title' => null, 'error' => 'tikwm answered but the first video had no id.'];
        }
        $handle = ltrim($watch->channel_ref, '@');

        return [
            'ok' => true,
            'video_id' => $videoId,
            'video_url' => "https://www.tiktok.com/@{$handle}/video/{$videoId}",
            'video_title' => isset($first['title']) ? (string) $first['title'] : null,
            'error' => null,
        ];
    }

    /**
     * Check one watch: fetch the latest video, and create a job when
     * it is new. $force bypasses the interval rule (manual "Check
     * now" — the controller enforces its own 5-minute cooldown).
     * Returns ['checked' => bool, 'created_job_id' => ?int,
     * 'video_id' => ?string, 'error' => ?string, 'reason' => ?string].
     * 'checked' is false when the watch was not due (no fetch, no
     * state change). last_checked_at advances on every real check,
     * success or failure; last_seen_* only advance with a created job.
     */
    public static function checkWatch(ChannelWatch $watch, bool $force = false): array
    {
        if (! $force && ! $watch->isDue()) {
            return ['checked' => false, 'created_job_id' => null, 'video_id' => null, 'error' => null, 'reason' => 'not_due'];
        }

        $latest = self::latestVideo($watch);
        $watch->last_checked_at = now();

        if (! $latest['ok']) {
            $watch->last_error = $latest['error'];
            $watch->save();

            return ['checked' => true, 'created_job_id' => null, 'video_id' => null, 'error' => $latest['error'], 'reason' => 'fetch_failed'];
        }

        // Already seen (or already handled) — no job, no error.
        if ($latest['video_id'] === $watch->last_seen_video_id
            || ChannelWatchDetection::where('channel_watch_id', $watch->id)
                ->where('video_id', $latest['video_id'])->exists()) {
            $watch->last_error = null;
            $watch->save();

            return ['checked' => true, 'created_job_id' => null, 'video_id' => $latest['video_id'], 'error' => null, 'reason' => 'already_seen'];
        }

        $created = self::createJobForVideo($watch, $latest);
        if (! $created['ok']) {
            // The video is NOT marked seen, so the next check retries
            // it instead of silently dropping it.
            $watch->last_error = $created['error'];
            $watch->save();

            // Full notification coverage (2026-12-06): the owner
            // is told the job could NOT be created — otherwise
            // they hear nothing at all (no job exists to fire its
            // own started/ready pushes). Deduped per watch + video:
            // the retries that follow must NOT re-notify.
            self::notifyWatchEvent(
                $watch,
                Notification::TYPE_CHANNEL_WATCH_FAILED,
                'channel_watch_failed',
                "New video on ".self::channelLabel($watch),
                "New video on ".self::channelLabel($watch)." — the clip job could not be created: {$created['error']}",
                '/channel-watches',
                (string) $latest['video_id'],
            );

            return ['checked' => true, 'created_job_id' => null, 'video_id' => $latest['video_id'], 'error' => $created['error'], 'reason' => 'job_failed'];
        }

        $watch->last_error = null;
        $watch->save();

        // Full notification coverage (2026-12-06): the owner is
        // told a new video was found and clipping started. The
        // job's own started/ready pushes still fire too — a
        // different fact (detection vs progress), not a duplicate.
        self::notifyWatchEvent(
            $watch,
            Notification::TYPE_CHANNEL_WATCH_NEW_VIDEO,
            'channel_watch_new_video',
            "New video on ".self::channelLabel($watch),
            "New video on ".self::channelLabel($watch)." — clipping started as Job #{$created['job']->id}.",
            "/jobs/{$created['job']->id}",
            (string) $latest['video_id'],
            $created['job']->id,
        );

        return ['checked' => true, 'created_job_id' => $created['job']->id, 'video_id' => $latest['video_id'], 'error' => null, 'reason' => 'job_created'];
    }

    /** The channel as the user knows it (resolved title, else ref). */
    private static function channelLabel(ChannelWatch $watch): string
    {
        $label = $watch->channel_title ?? $watch->channel_ref;

        return $label !== null && trim((string) $label) !== '' ? (string) $label : 'the channel';
    }

    /**
     * Bell + push for one watch event, to the watch owner only.
     * Best-effort via UserNotifier (never throws, never breaks
     * the check). Dedupe key is per watch + video + event, so a
     * retried job_failed notifies exactly once.
     */
    private static function notifyWatchEvent(
        ChannelWatch $watch,
        string $type,
        string $event,
        string $title,
        string $body,
        string $link,
        string $videoId,
        ?int $jobId = null,
    ): void {
        $user = $watch->user;
        if ($user === null) {
            return;
        }

        UserNotifier::notify(
            $user,
            $type,
            $title,
            $body,
            $link,
            "{$event}:{$watch->id}:{$videoId}",
            $jobId,
        );
    }

    /**
     * Create the job for one newly detected video, in the same
     * transaction as the detection row + the watch's last_seen
     * advance — either all three land, or none does. The job is
     * built through JobController::buildSettings, with the same
     * gates JobController::store applies, so a watch job is never
     * above the user's limits and never in a project they cannot
     * edit. Returns ['ok' => bool, 'job' => ?ProcessingJob, 'error' => ?string].
     */
    public static function createJobForVideo(ChannelWatch $watch, array $video): array
    {
        $user = $watch->user;
        $project = $watch->project;
        if ($user === null || $project === null) {
            return ['ok' => false, 'job' => null, 'error' => 'The watch has no owner or project anymore.'];
        }
        if (! $project->userCanEdit($user)) {
            return ['ok' => false, 'job' => null, 'error' => 'You can no longer edit the watch project.'];
        }

        $validated = $watch->job_settings ?? [];
        $validated['notes'] = self::jobNote($watch, $video);
        $videoUrl = (string) $video['video_url'];
        if (! JobController::isAllowedSourceUrl($videoUrl)) {
            return ['ok' => false, 'job' => null, 'error' => 'The detected video link is not an allowed source URL.'];
        }

        foreach ([
            PlatformGate::forJobCreation($user),
            PlatformGate::forJobSettings($validated, false),
            PlatformGate::dailyLimit($user),
            PlatformGate::totalClips($user, QueueEstimate::expectedClipRows($validated)),
            PlatformGate::exportTier($user, $validated['export_resolution'] ?? $validated['export_quality'] ?? null),
        ] as $gateError) {
            if ($gateError !== null) {
                $data = $gateError->getData(true);

                return ['ok' => false, 'job' => null, 'error' => (string) ($data['message'] ?? 'Job creation was blocked by a platform limit.')];
            }
        }

        $settings = JobController::buildSettings(
            $validated, 'link', $videoUrl, null, $user
        );

        try {
            $job = DB::transaction(function () use ($watch, $user, $project, $settings, $video, $videoUrl) {
                $created = ProcessingJob::create([
                    'project_id' => $project->id,
                    'user_id' => $user->id,
                    'media_asset_id' => null,
                    'state' => ProcessingJob::STATE_QUEUED,
                    'stage' => 'Queued',
                    'progress' => 0,
                    'settings' => $settings,
                    'source_type' => 'link',
                    'source_url' => $videoUrl,
                    'source_path' => null,
                    'disk' => MediaStorage::DISK_LOCAL,
                    'campaign_manual_checks' => CampaignChecklist::manualChecksForJob($settings),
                ]);

                ChannelWatchDetection::create([
                    'channel_watch_id' => $watch->id,
                    'video_id' => (string) $video['video_id'],
                    'video_url' => $videoUrl,
                    'video_title' => $video['video_title'] ?? null,
                    'job_id' => $created->id,
                ]);

                $watch->last_seen_video_id = (string) $video['video_id'];
                $watch->last_seen_video_title = $video['video_title'] ?? null;
                $watch->save();

                return $created;
            });
        } catch (\Throwable $e) {
            return ['ok' => false, 'job' => null, 'error' => 'Could not create the job: '.$e->getMessage()];
        }

        return ['ok' => true, 'job' => $job, 'error' => null];
    }

    /** The note the auto-job carries (the worker surfaces settings.notes on the job). */
    private static function jobNote(ChannelWatch $watch, array $video): string
    {
        $title = $video['video_title'] ?? 'untitled video';
        $channel = $watch->channel_title ?? $watch->channel_ref;
        $note = "Auto-created by Channel watch: {$channel} ({$watch->platform}) — new video “{$title}”.";
        if ($watch->platform === 'youtube') {
            $note .= ' YouTube downloads are bot-blocked from this server, so this job may fail at the download step — a file upload of the same video works instead.';
        }

        return $note;
    }

    /**
     * Check every due watch (the artisan command + the muse
     * endpoint share this). $limit caps one run so a long watch
     * list can never stall the bridge poll.
     */
    public static function checkDue(int $limit = 10): array
    {
        $watches = ChannelWatch::query()
            ->where('status', ChannelWatch::STATUS_ACTIVE)
            ->orderBy('last_checked_at')
            ->limit($limit)
            ->get();

        $summary = ['checked' => 0, 'jobs_created' => [], 'errors' => []];
        foreach ($watches as $watch) {
            $result = self::checkWatch($watch);
            if (! $result['checked']) {
                continue;
            }
            $summary['checked']++;
            if ($result['created_job_id'] !== null) {
                $summary['jobs_created'][] = [
                    'watch_id' => $watch->id,
                    'job_id' => $result['created_job_id'],
                    'video_id' => $result['video_id'],
                ];
            } elseif ($result['error'] !== null) {
                $summary['errors'][] = [
                    'watch_id' => $watch->id,
                    'error' => $result['error'],
                ];
            }
        }

        return $summary;
    }
}
