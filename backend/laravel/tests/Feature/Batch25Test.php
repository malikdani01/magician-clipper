<?php

namespace Tests\Feature;

use App\Models\ChannelWatch;
use App\Models\Clip;
use App\Models\ClipRerender;
use App\Models\LibraryMusic;
use App\Models\ProcessingJob;
use App\Models\Project;
use App\Models\TrendingSound;
use App\Models\User;
use App\Support\ChannelWatchService;
use App\Support\TrendingSoundService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Storage;
use Tests\TestCase;

/**
 * Batch 25 (2026-12-01) — Viral intelligence v2: trending sounds,
 * hook variants, best time to post, channel watch.
 *
 * Honesty rules tested here: a trending list is only ever served
 * from a live fetch (never invented); a hook variant must be one
 * the worker derived for that clip; a channel watch never creates
 * two jobs for one video; a TikTok detection failure is recorded,
 * never papered over with a guessed job.
 */
class Batch25Test extends TestCase
{
    use RefreshDatabase;

    private const MUSE_KEY = 'test-muse-key-1234567890abcdef';

    protected function setUp(): void
    {
        parent::setUp();
        config(['app.muse_job_api_key' => self::MUSE_KEY]);
        Storage::fake('local');
    }

    private function museHeaders(): array
    {
        return ['X-Muse-Api-Key' => self::MUSE_KEY];
    }

    private function realMp3Bytes(): string
    {
        $path = sys_get_temp_dir().'/batch25-test-tone.mp3';
        if (! is_file($path)) {
            $cmd = ['ffmpeg', '-y', '-v', 'error',
                '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1',
                '-c:a', 'libmp3lame', $path];
            $proc = proc_open($cmd, [1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes);
            $code = proc_close($proc);
            $this->assertSame(0, $code, 'ffmpeg could not make the test MP3');
        }

        return (string) file_get_contents($path);
    }

    private function createLinkJob(User $user, array $overrides = []): array
    {
        $response = $this->actingAs($user, 'sanctum')->postJson('/api/v1/jobs', array_merge([
            'platform' => 'tiktok',
            'aspect_ratio' => '9:16',
            'clip_count' => 3,
            'duration_mode' => 'exact',
            'duration_seconds' => 30,
            'captions_enabled' => true,
            'captions_language' => 'english',
            'on_screen_text' => false,
            'job_type' => 'myself',
            'layout' => 'center_crop',
            'source_url' => 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        ], $overrides));
        $response->assertStatus(201);

        return $response->json('job');
    }

    /** A finished job with one ready clip (real MP4 on the fake disk). */
    private function createReadyClip(User $user, ?array $variants = null, array $jobOverrides = []): Clip
    {
        $job = $this->createLinkJob($user, $jobOverrides);
        $this->patchJson(
            "/api/v1/muse/jobs/{$job['id']}/status",
            ['status' => 'Processing'],
            $this->museHeaders()
        )->assertStatus(200);

        $file = new UploadedFile(
            base_path('../../demo/demo-source-3min.mp4'),
            'clip.mp4',
            'video/mp4',
            null,
            true
        );
        $this->post(
            "/api/v1/muse/jobs/{$job['id']}/clips",
            ['file' => $file, 'title' => 'Clip 1', 'score' => 0.8],
            $this->museHeaders()
        )->assertStatus(201);

        $this->patchJson(
            "/api/v1/muse/jobs/{$job['id']}/status",
            ['status' => 'Ready'],
            $this->museHeaders()
        )->assertStatus(200);

        $clip = Clip::where('job_id', $job['id'])->firstOrFail();
        $clip->update([
            'caption_style' => 'punchy',
            'hook_variants' => $variants ?? ['First hook here', 'Second hook here', 'Third hook here'],
        ]);

        return $clip->fresh();
    }

    private function createProject(User $user): Project
    {
        return $user->projects()->create(['title' => 'Watch project']);
    }

    private function watchSettings(array $overrides = []): array
    {
        return array_merge([
            'platform' => 'tiktok',
            'aspect_ratio' => '9:16',
            'clip_count' => 3,
            'duration_mode' => 'exact',
            'duration_seconds' => 20,
            'captions_enabled' => false,
        ], $overrides);
    }

    private function youtubeRss(string $latestId = 'VID_NEW', string $latestTitle = 'New video title'): string
    {
        return <<<XML
        <?xml version="1.0" encoding="UTF-8"?>
        <feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns="http://www.w3.org/2005/Atom">
         <title>Test Channel</title>
         <entry><id>yt:video:{$latestId}</id><yt:videoId>{$latestId}</yt:videoId><title>{$latestTitle}</title><link rel="alternate" href="https://www.youtube.com/watch?v={$latestId}"/><published>2026-12-01T00:00:00+00:00</published></entry>
         <entry><id>yt:video:VID_OLD</id><yt:videoId>VID_OLD</yt:videoId><title>Old video</title><link rel="alternate" href="https://www.youtube.com/watch?v=VID_OLD"/><published>2026-11-01T00:00:00+00:00</published></entry>
        </feed>
        XML;
    }

    private function youtubeChannelHtml(string $channelId = 'UCBR8-60-B28hp2BmDPdntcQ'): string
    {
        return '<html><head>'
            .'<meta property="og:title" content="Test Channel">'
            .'<meta property="og:url" content="https://www.youtube.com/channel/'.$channelId.'">'
            .'</head><body>{"externalId":"'.$channelId.'"}</body></html>';
    }

    // --- Trending sounds -------------------------------------------------

    public function test_trending_list_unavailable_when_tiktok_refuses(): void
    {
        $user = User::factory()->create();
        Http::fake([
            'www.tiktok.com/*' => Http::response([
                'status_code' => 10201,
                'status_msg' => 'missing required fields...',
            ], 400),
        ]);

        $response = $this->actingAs($user, 'sanctum')->getJson('/api/v1/trending-sounds');

        $response->assertOk();
        $this->assertFalse($response->json('available'));
        $this->assertSame([], $response->json('items'));
        $this->assertStringContainsString('missing required fields', $response->json('reason'));
        $this->assertStringContainsString('signed', $response->json('reason'));
        $this->assertDatabaseCount('trending_sounds', 0);
    }

    public function test_trending_list_serves_fresh_cache_without_fetching(): void
    {
        $user = User::factory()->create();
        TrendingSound::create([
            'music_id' => '111', 'title' => 'Fresh Sound', 'author' => 'Somebody',
            'play_url' => 'https://example.com/audio/fresh.mp3', 'video_count' => 9000,
            'source' => 'tiktok', 'fetched_at' => now(),
        ]);
        Http::fake();

        $response = $this->actingAs($user, 'sanctum')->getJson('/api/v1/trending-sounds');

        $response->assertOk();
        $this->assertTrue($response->json('available'));
        $this->assertCount(1, $response->json('items'));
        $this->assertSame('Fresh Sound', $response->json('items.0.title'));
        Http::assertSentCount(0);
    }

    public function test_trending_refresh_parses_flat_and_nested_items_and_drops_unusable_ones(): void
    {
        $user = User::factory()->create();
        Http::fake([
            'www.tiktok.com/*' => Http::response([
                'music_list' => [
                    ['id' => '1', 'title' => 'Flat Sound', 'author' => 'A',
                        'play_url' => 'https://example.com/audio/1.mp3', 'video_count' => 500],
                    ['music_info' => ['id' => '2', 'title' => 'Nested Sound', 'author' => 'B',
                        'play_url' => ['uri' => 'https://example.com/audio/2.mp3'], 'use_count' => 700]],
                    ['id' => '3', 'title' => 'No audio', 'author' => 'C'],
                    ['id' => '4', 'author' => 'D', 'play_url' => 'https://example.com/audio/4.mp3'],
                ],
            ], 200),
        ]);

        $response = $this->actingAs($user, 'sanctum')->getJson('/api/v1/trending-sounds');

        $response->assertOk();
        $this->assertTrue($response->json('available'));
        $items = $response->json('items');
        $this->assertCount(2, $items);
        $this->assertSame('Nested Sound', $items[0]['title']);
        $this->assertSame(700, $items[0]['video_count']);
        $this->assertSame('Flat Sound', $items[1]['title']);
        $this->assertDatabaseCount('trending_sounds', 2);
    }

    public function test_trending_save_downloads_sound_as_library_track_once(): void
    {
        $user = User::factory()->create();
        $sound = TrendingSound::create([
            'music_id' => '777', 'title' => 'Trending Beat', 'author' => 'DJ Test',
            'play_url' => 'https://example.com/audio/trend.mp3', 'video_count' => 12000,
            'source' => 'tiktok', 'fetched_at' => now(),
        ]);
        Http::fake([
            'example.com/*' => Http::response($this->realMp3Bytes(), 200, [
                'Content-Type' => 'audio/mpeg',
            ]),
        ]);

        $first = $this->actingAs($user, 'sanctum')
            ->postJson("/api/v1/trending-sounds/{$sound->id}/save");
        $first->assertStatus(201);
        $track = $first->json('track');
        $this->assertSame('Trending Beat', $track['title']);
        $this->assertSame('tiktok-sound', $track['license']);
        $this->assertSame('TikTok sound', $track['license_name']);
        $this->assertFalse($track['commercial_use_allowed']);
        $this->assertStringContainsString('TikTok sound', $track['attribution']);
        $this->assertDatabaseHas('library_music', ['id' => $track['id']]);

        // A second save returns the same track — no duplicate file.
        $second = $this->actingAs($user, 'sanctum')
            ->postJson("/api/v1/trending-sounds/{$sound->id}/save");
        $second->assertOk();
        $this->assertSame($track['id'], $second->json('track.id'));
        $this->assertDatabaseCount('library_music', 1);
    }

    public function test_trending_save_rejects_sound_without_audio_url(): void
    {
        $user = User::factory()->create();
        $sound = TrendingSound::create([
            'music_id' => '888', 'title' => 'Silent Sound', 'author' => null,
            'play_url' => null, 'source' => 'tiktok', 'fetched_at' => now(),
        ]);

        $this->actingAs($user, 'sanctum')
            ->postJson("/api/v1/trending-sounds/{$sound->id}/save")
            ->assertStatus(422);
    }

    public function test_parse_music_list_caps_at_twenty(): void
    {
        $list = [];
        for ($i = 1; $i <= 25; $i++) {
            $list[] = ['id' => (string) $i, 'title' => "Sound {$i}",
                'play_url' => "https://example.com/audio/{$i}.mp3"];
        }

        $this->assertCount(20, TrendingSoundService::parseMusicList($list));
        $this->assertSame([], TrendingSoundService::parseMusicList('not-an-array'));
    }

    // --- Best time to post -----------------------------------------------

    public function test_best_time_returns_general_guidance_not_personalised(): void
    {
        $user = User::factory()->create();

        $response = $this->actingAs($user, 'sanctum')->getJson('/api/v1/best-time-to-post');

        $response->assertOk();
        $platforms = $response->json('platforms');
        $this->assertCount(3, $platforms);
        $this->assertSame(['tiktok', 'instagram', 'youtube_shorts'],
            array_column($platforms, 'platform'));
        foreach ($platforms as $platform) {
            $this->assertNotEmpty($platform['windows']);
            $this->assertNotEmpty($platform['best_days']);
        }
        $this->assertSame('Asia/Karachi', $response->json('timezone'));
        $this->assertFalse($response->json('personalised'));
        $this->assertSame('analytics_not_connected', $response->json('personalised_reason'));
    }

    // --- Hook variants -----------------------------------------------------

    public function test_use_hook_queues_rerender_with_chosen_text(): void
    {
        $user = User::factory()->create();
        $clip = $this->createReadyClip($user);

        $response = $this->actingAs($user, 'sanctum')
            ->postJson("/api/v1/clips/{$clip->id}/use-hook", ['variant_index' => 1]);

        $response->assertStatus(202);
        $rerender = $response->json('rerender');
        $this->assertSame('Second hook here', $rerender['headline_override']);
        $this->assertSame('punchy', $rerender['caption_style']);
        $this->assertSame('queued', $rerender['status']);
        $this->assertDatabaseHas('clip_rerenders', [
            'clip_id' => $clip->id,
            'headline_override' => 'Second hook here',
        ]);
    }

    public function test_use_hook_rejects_unknown_index_and_second_in_flight(): void
    {
        $user = User::factory()->create();
        $clip = $this->createReadyClip($user);

        $this->actingAs($user, 'sanctum')
            ->postJson("/api/v1/clips/{$clip->id}/use-hook", ['variant_index' => 5])
            ->assertStatus(422);

        $this->actingAs($user, 'sanctum')
            ->postJson("/api/v1/clips/{$clip->id}/use-hook", ['variant_index' => 0])
            ->assertStatus(202);

        $this->actingAs($user, 'sanctum')
            ->postJson("/api/v1/clips/{$clip->id}/use-hook", ['variant_index' => 2])
            ->assertStatus(409);
    }

    public function test_use_hook_rejects_clip_without_variants_and_campaign_clip(): void
    {
        $user = User::factory()->create();
        $noVariants = $this->createReadyClip($user, []);
        $this->actingAs($user, 'sanctum')
            ->postJson("/api/v1/clips/{$noVariants->id}/use-hook", ['variant_index' => 0])
            ->assertStatus(422);

        $campaignClip = $this->createReadyClip($user, ['Hook one'], [
            'campaign_brief' => 'Brand: Test. Required OST: "Buy now".',
            'job_type' => 'campaign',
        ]);
        // The variants are set by hand here — the endpoint must
        // still refuse, because campaign clips never take variants.
        $this->actingAs($user, 'sanctum')
            ->postJson("/api/v1/clips/{$campaignClip->id}/use-hook", ['variant_index' => 0])
            ->assertStatus(422);
    }

    public function test_use_hook_rejects_other_users_clip(): void
    {
        $user = User::factory()->create();
        $other = User::factory()->create();
        $clip = $this->createReadyClip($user);

        $this->actingAs($other, 'sanctum')
            ->postJson("/api/v1/clips/{$clip->id}/use-hook", ['variant_index' => 0])
            ->assertStatus(403);
    }

    public function test_store_clip_accepts_and_rejects_hook_variants(): void
    {
        $user = User::factory()->create();
        $job = $this->createLinkJob($user);
        $this->patchJson(
            "/api/v1/muse/jobs/{$job['id']}/status",
            ['status' => 'Processing'],
            $this->museHeaders()
        )->assertStatus(200);

        $file = new UploadedFile(
            base_path('../../demo/demo-source-3min.mp4'),
            'clip.mp4', 'video/mp4', null, true
        );
        $this->post(
            "/api/v1/muse/jobs/{$job['id']}/clips",
            ['file' => $file, 'title' => 'Clip 1', 'score' => 0.8,
                'hook_variants' => json_encode(['One hook', 'Two hook'])],
            $this->museHeaders()
        )->assertStatus(201);
        $this->assertDatabaseHas('clips', [
            'job_id' => $job['id'],
            'hook_variants' => json_encode(['One hook', 'Two hook']),
        ]);

        $bad = new UploadedFile(
            base_path('../../demo/demo-source-3min.mp4'),
            'clip.mp4', 'video/mp4', null, true
        );
        $this->post(
            "/api/v1/muse/jobs/{$job['id']}/clips",
            ['file' => $bad, 'title' => 'Clip 2', 'score' => 0.8,
                'hook_variants' => json_encode(['a', 'b', 'c', 'd'])],
            $this->museHeaders()
        )->assertStatus(422);
    }

    // --- Channel watch -----------------------------------------------------

    public function test_parse_channel_url_cases(): void
    {
        $this->assertSame(
            ['platform' => 'youtube', 'kind' => 'channel_id', 'ref' => 'UCBR8-60-B28hp2BmDPdntcQ'],
            ChannelWatchService::parseChannelUrl('https://www.youtube.com/channel/UCBR8-60-B28hp2BmDPdntcQ')
        );
        $this->assertSame(
            ['platform' => 'youtube', 'kind' => 'handle', 'ref' => '@YouTube'],
            ChannelWatchService::parseChannelUrl('https://www.youtube.com/@YouTube')
        );
        $this->assertSame(
            ['platform' => 'youtube', 'kind' => 'channel_id', 'ref' => 'UCBR8-60-B28hp2BmDPdntcQ'],
            ChannelWatchService::parseChannelUrl('UCBR8-60-B28hp2BmDPdntcQ')
        );
        $this->assertSame(
            ['platform' => 'tiktok', 'kind' => 'handle', 'ref' => '@tiktok'],
            ChannelWatchService::parseChannelUrl('https://www.tiktok.com/@tiktok')
        );
        $this->assertNull(ChannelWatchService::parseChannelUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ'));
        $this->assertNull(ChannelWatchService::parseChannelUrl('https://example.com/@someone'));
        $this->assertNull(ChannelWatchService::parseChannelUrl('not a url'));
    }

    public function test_store_resolves_youtube_handle_and_creates_watch(): void
    {
        $user = User::factory()->create();
        $project = $this->createProject($user);
        Http::fake([
            'www.youtube.com/*' => Http::response($this->youtubeChannelHtml(), 200),
        ]);

        $response = $this->actingAs($user, 'sanctum')->postJson('/api/v1/channel-watches', array_merge(
            $this->watchSettings(),
            ['channel_url' => 'https://www.youtube.com/@YouTube', 'project_id' => $project->id]
        ));

        $response->assertStatus(201);
        $watch = $response->json('watch');
        $this->assertSame('youtube', $watch['platform']);
        $this->assertSame('UCBR8-60-B28hp2BmDPdntcQ', $watch['channel_ref']);
        $this->assertSame('Test Channel', $watch['channel_title']);
        $this->assertSame('active', $watch['status']);
        $this->assertDatabaseHas('channel_watches', ['id' => $watch['id']]);
    }

    public function test_store_rejects_bad_url_and_duplicate(): void
    {
        $user = User::factory()->create();
        $project = $this->createProject($user);
        Http::fake([
            'www.youtube.com/*' => Http::response($this->youtubeChannelHtml(), 200),
        ]);

        $bad = $this->actingAs($user, 'sanctum')->postJson('/api/v1/channel-watches', array_merge(
            $this->watchSettings(),
            ['channel_url' => 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'project_id' => $project->id]
        ));
        $bad->assertStatus(422);

        // A YouTube channel with Instagram job settings is VALID —
        // source and destination platforms are different axes.
        $cross = $this->actingAs($user, 'sanctum')->postJson('/api/v1/channel-watches', array_merge(
            $this->watchSettings(['platform' => 'instagram']),
            ['channel_url' => 'https://www.youtube.com/@YouTube', 'project_id' => $project->id]
        ));
        $cross->assertStatus(201);

        $duplicate = $this->actingAs($user, 'sanctum')->postJson('/api/v1/channel-watches', array_merge(
            $this->watchSettings(),
            ['channel_url' => 'https://www.youtube.com/channel/UCBR8-60-B28hp2BmDPdntcQ', 'project_id' => $project->id]
        ));
        $duplicate->assertStatus(422);
    }

    public function test_check_creates_one_job_for_new_video_and_none_for_repeat(): void
    {
        $user = User::factory()->create();
        $project = $this->createProject($user);
        $watch = ChannelWatch::create([
            'user_id' => $user->id,
            'project_id' => $project->id,
            'platform' => 'youtube',
            'channel_url' => 'https://www.youtube.com/@YouTube',
            'channel_ref' => 'UCBR8-60-B28hp2BmDPdntcQ',
            'channel_title' => 'Test Channel',
            'job_settings' => $this->watchSettings(),
            'check_interval_minutes' => 60,
            'status' => 'active',
        ]);
        Http::fake([
            'www.youtube.com/*' => Http::response($this->youtubeRss(), 200, [
                'Content-Type' => 'application/xml',
            ]),
        ]);

        $response = $this->actingAs($user, 'sanctum')
            ->postJson("/api/v1/channel-watches/{$watch->id}/check");
        $response->assertOk();
        $result = $response->json('result');
        $this->assertTrue($result['checked']);
        $this->assertNotNull($result['created_job_id']);
        $this->assertSame('VID_NEW', $result['video_id']);

        $job = ProcessingJob::findOrFail($result['created_job_id']);
        $this->assertSame('https://www.youtube.com/watch?v=VID_NEW', $job->source_url);
        $this->assertSame('link', $job->source_type);
        $this->assertSame('queued', $job->state);
        $this->assertSame(3, $job->settings['clip_count']);
        $this->assertSame(20, $job->settings['duration_seconds']);
        $this->assertStringContainsString('Auto-created by Channel watch', $job->settings['notes']);
        $this->assertStringContainsString('bot-blocked', $job->settings['notes']);
        $this->assertDatabaseHas('channel_watch_detections', [
            'channel_watch_id' => $watch->id,
            'video_id' => 'VID_NEW',
            'job_id' => $job->id,
        ]);
        $this->assertSame('VID_NEW', $watch->fresh()->last_seen_video_id);
        $this->assertNull($watch->fresh()->last_error);

        // A forced second check for the same video creates NO second job.
        $again = ChannelWatchService::checkWatch($watch->fresh(), true);
        $this->assertTrue($again['checked']);
        $this->assertNull($again['created_job_id']);
        $this->assertSame('already_seen', $again['reason']);
        $this->assertSame(1, ProcessingJob::where('user_id', $user->id)->count());
    }

    public function test_check_with_already_seen_video_creates_no_job(): void
    {
        $user = User::factory()->create();
        $project = $this->createProject($user);
        $watch = ChannelWatch::create([
            'user_id' => $user->id,
            'project_id' => $project->id,
            'platform' => 'youtube',
            'channel_url' => 'https://www.youtube.com/@YouTube',
            'channel_ref' => 'UCBR8-60-B28hp2BmDPdntcQ',
            'channel_title' => 'Test Channel',
            'job_settings' => $this->watchSettings(),
            'check_interval_minutes' => 60,
            'last_seen_video_id' => 'VID_NEW',
            'status' => 'active',
        ]);
        Http::fake([
            'www.youtube.com/*' => Http::response($this->youtubeRss(), 200),
        ]);

        $result = ChannelWatchService::checkWatch($watch->fresh(), true);

        $this->assertTrue($result['checked']);
        $this->assertNull($result['created_job_id']);
        $this->assertSame('already_seen', $result['reason']);
        $this->assertSame(0, ProcessingJob::where('user_id', $user->id)->count());
    }

    public function test_check_records_tiktok_detection_unavailable_honestly(): void
    {
        $user = User::factory()->create();
        $project = $this->createProject($user);
        $watch = ChannelWatch::create([
            'user_id' => $user->id,
            'project_id' => $project->id,
            'platform' => 'tiktok',
            'channel_url' => 'https://www.tiktok.com/@tiktok',
            'channel_ref' => '@tiktok',
            'channel_title' => '@tiktok',
            'job_settings' => $this->watchSettings(),
            'check_interval_minutes' => 60,
            'status' => 'active',
        ]);
        Http::fake([
            'www.tikwm.com/*' => Http::response([
                'code' => -1,
                'msg' => 'Url parsing is failed! Please check url.',
            ], 200),
        ]);

        $result = ChannelWatchService::checkWatch($watch->fresh(), true);

        $this->assertTrue($result['checked']);
        $this->assertNull($result['created_job_id']);
        $this->assertStringContainsString('unavailable', $result['error']);
        $this->assertSame(0, ProcessingJob::where('user_id', $user->id)->count());
        $this->assertNotNull($watch->fresh()->last_checked_at);
        $this->assertStringContainsString('unavailable', $watch->fresh()->last_error);
    }

    public function test_manual_check_cooldown_pause_resume_and_delete(): void
    {
        $user = User::factory()->create();
        $project = $this->createProject($user);
        $watch = ChannelWatch::create([
            'user_id' => $user->id,
            'project_id' => $project->id,
            'platform' => 'youtube',
            'channel_url' => 'https://www.youtube.com/@YouTube',
            'channel_ref' => 'UCBR8-60-B28hp2BmDPdntcQ',
            'channel_title' => 'Test Channel',
            'job_settings' => $this->watchSettings(),
            'check_interval_minutes' => 60,
            'last_checked_at' => now(),
            'status' => 'active',
        ]);

        $this->actingAs($user, 'sanctum')
            ->postJson("/api/v1/channel-watches/{$watch->id}/check")
            ->assertStatus(429);

        $paused = $this->actingAs($user, 'sanctum')
            ->patchJson("/api/v1/channel-watches/{$watch->id}", ['status' => 'paused']);
        $paused->assertOk();
        $this->assertSame('paused', $paused->json('watch.status'));

        $this->actingAs($user, 'sanctum')
            ->postJson("/api/v1/channel-watches/{$watch->id}/check")
            ->assertStatus(422);

        $this->actingAs($user, 'sanctum')
            ->patchJson("/api/v1/channel-watches/{$watch->id}", ['status' => 'active'])
            ->assertOk();

        $this->actingAs($user, 'sanctum')
            ->deleteJson("/api/v1/channel-watches/{$watch->id}")
            ->assertOk();
        $this->assertDatabaseMissing('channel_watches', ['id' => $watch->id]);
    }

    public function test_muse_check_endpoint_returns_summary(): void
    {
        $user = User::factory()->create();
        $project = $this->createProject($user);
        ChannelWatch::create([
            'user_id' => $user->id,
            'project_id' => $project->id,
            'platform' => 'youtube',
            'channel_url' => 'https://www.youtube.com/@YouTube',
            'channel_ref' => 'UCBR8-60-B28hp2BmDPdntcQ',
            'channel_title' => 'Test Channel',
            'job_settings' => $this->watchSettings(),
            'check_interval_minutes' => 60,
            'status' => 'active',
        ]);
        Http::fake([
            'www.youtube.com/*' => Http::response($this->youtubeRss(), 200),
        ]);

        $response = $this->postJson('/api/v1/muse/channel-watches/check', [], $this->museHeaders());

        $response->assertOk();
        $this->assertSame(1, $response->json('checked'));
        $this->assertCount(1, $response->json('jobs_created'));
        $this->assertSame([], $response->json('errors'));
    }

    public function test_muse_check_endpoint_refuses_without_key(): void
    {
        // Without the muse key the endpoint refuses (401), before
        // any watch is touched.
        $this->postJson('/api/v1/muse/channel-watches/check', [])
            ->assertStatus(401);
    }

    public function test_watch_index_is_scoped_to_the_signed_in_user(): void
    {
        $user = User::factory()->create();
        $other = User::factory()->create();
        $project = $this->createProject($user);
        ChannelWatch::create([
            'user_id' => $user->id,
            'project_id' => $project->id,
            'platform' => 'youtube',
            'channel_url' => 'https://www.youtube.com/@YouTube',
            'channel_ref' => 'UCBR8-60-B28hp2BmDPdntcQ',
            'channel_title' => 'Test Channel',
            'job_settings' => $this->watchSettings(),
            'status' => 'active',
        ]);

        $mine = $this->actingAs($user, 'sanctum')->getJson('/api/v1/channel-watches');
        $mine->assertOk();
        $this->assertCount(1, $mine->json('watches'));

        $theirs = $this->actingAs($other, 'sanctum')->getJson('/api/v1/channel-watches');
        $theirs->assertOk();
        $this->assertCount(0, $theirs->json('watches'));
    }
}
