<?php

namespace Tests\Feature;

use App\Models\Clip;
use App\Models\LibraryMusic;
use App\Models\ProcessingJob;
use App\Models\StockFootageSetting;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Storage;
use Tests\TestCase;

/**
 * Batch 21 (2026-11-29): templates library, licensed music +
 * stock library, auto chapters, better multilingual.
 *
 * - Templates: presets can be renamed + re-saved (PATCH), fetched
 *   one at a time, and never edited across users (404).
 * - Chapters: the worker reports them with the final Ready status;
 *   they are stored verbatim, shown on the job, and land in the
 *   EDL (comment) + FCPXML (marker) exports. Malformed chapters
 *   are a 422, never stored guesses.
 * - Multilingual: captions_language accepts the 23 new Whisper
 *   languages (plus the legacy four); an unknown code is a 422.
 * - Stock Library: Pexels search needs the saved key (422 without
 *   it); Openverse music search needs no key and only offers
 *   commercial + modification licences; a picked track is
 *   downloaded once, ffprobe-validated, and kept for jobs.
 */
class Batch21Test extends TestCase
{
    use RefreshDatabase;

    private const MUSE_KEY = 'test-muse-key-1234567890abcdef';

    private function museHeaders(): array
    {
        return ['X-Muse-Api-Key' => self::MUSE_KEY];
    }

    protected function setUp(): void
    {
        parent::setUp();
        config(['app.muse_job_api_key' => self::MUSE_KEY]);
        Storage::fake('local');
    }

    private function createJob(User $user, array $overrides = []): array
    {
        $response = $this->actingAs($user, 'sanctum')->postJson('/api/v1/jobs', array_merge([
            'platform' => 'tiktok',
            'aspect_ratio' => '9:16',
            'clip_count' => 3,
            'duration_mode' => 'exact',
            'duration_seconds' => 30,
            'source_url' => 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        ], $overrides));
        $response->assertStatus(201);

        return $response->json('job');
    }

    private function presetSettings(array $overrides = []): array
    {
        return array_merge([
            'platform' => 'tiktok',
            'aspect_ratio' => '9:16',
            'clip_count' => 3,
            'duration_mode' => 'exact',
            'duration_seconds' => 20,
        ], $overrides);
    }

    private function createPreset(User $user, string $name = 'Viral short', array $settings = []): array
    {
        $response = $this->actingAs($user, 'sanctum')->postJson('/api/v1/presets', [
            'name' => $name,
            'settings' => $this->presetSettings($settings),
        ]);
        $response->assertStatus(201);

        return $response->json('preset');
    }

    private function createReadyClip(array $job, array $overrides = []): Clip
    {
        $jobRow = ProcessingJob::findOrFail($job['id']);

        return Clip::create(array_merge([
            'project_id' => $jobRow->project_id,
            'job_id' => $jobRow->id,
            'title' => 'Clip 1',
            'start_seconds' => 9.0,
            'end_seconds' => 29.0,
            'duration_seconds' => 20.0,
            'aspect_ratio' => '9:16',
            'status' => Clip::STATUS_READY,
            'output_path' => 'clips/'.$jobRow->id.'/clip.mp4',
        ], $overrides));
    }

    /** A real 1s MP3 (sine tone) ffprobe accepts as audio. */
    private function realMp3Bytes(): string
    {
        $path = sys_get_temp_dir().'/batch21-test-tone.mp3';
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

    // --- Templates (presets PATCH / GET) ---

    public function test_preset_can_be_renamed_and_resaved(): void
    {
        $user = User::factory()->create();
        $preset = $this->createPreset($user);

        $response = $this->actingAs($user, 'sanctum')->patchJson(
            "/api/v1/presets/{$preset['id']}",
            ['name' => 'Podcast cut', 'settings' => $this->presetSettings(['clip_count' => 5])]
        );
        $response->assertOk();
        $this->assertSame('Podcast cut', $response->json('preset.name'));
        $this->assertSame(5, $response->json('preset.settings.clip_count'));

        $shown = $this->actingAs($user, 'sanctum')->getJson("/api/v1/presets/{$preset['id']}");
        $shown->assertOk();
        $this->assertSame('Podcast cut', $shown->json('preset.name'));
    }

    public function test_preset_patch_rejects_bad_settings_and_other_users(): void
    {
        $user = User::factory()->create();
        $other = User::factory()->create();
        $preset = $this->createPreset($user);

        $bad = $this->actingAs($user, 'sanctum')->patchJson(
            "/api/v1/presets/{$preset['id']}",
            ['settings' => $this->presetSettings(['aspect_ratio' => '3:2'])]
        );
        $bad->assertStatus(422);

        $foreign = $this->actingAs($other, 'sanctum')->patchJson(
            "/api/v1/presets/{$preset['id']}",
            ['name' => 'Stolen']
        );
        $foreign->assertStatus(404);
        $foreignGet = $this->actingAs($other, 'sanctum')->getJson("/api/v1/presets/{$preset['id']}");
        $foreignGet->assertStatus(404);

        $dup = $this->createPreset($user, 'Second');
        $clash = $this->actingAs($user, 'sanctum')->patchJson(
            "/api/v1/presets/{$dup['id']}",
            ['name' => 'Viral short']
        );
        $clash->assertStatus(422);
    }

    // --- Auto chapters ---

    public function test_chapters_reported_with_ready_status_are_stored_and_shown(): void
    {
        $user = User::factory()->create();
        $job = $this->createJob($user);
        $chapters = [
            ['start' => 0.0, 'end' => 61.5, 'title' => 'Opening Hook'],
            ['start' => 61.5, 'end' => 122.0, 'title' => 'Main Story'],
        ];

        $response = $this->actingAs($user, 'sanctum')
            ->withHeaders($this->museHeaders())
            ->patchJson("/api/v1/muse/jobs/{$job['id']}/status", [
                'status' => 'Ready',
                'chapters' => $chapters,
            ]);
        $response->assertOk();

        $shown = $this->actingAs($user, 'sanctum')->getJson("/api/v1/jobs/{$job['id']}");
        $shown->assertOk();
        // (Whole-number floats come back as ints over JSON — the
        // values are identical, only the .0 is dropped.)
        $this->assertEquals($chapters, $shown->json('job.chapters'));
        $this->assertSame('ready', $shown->json('job.status'));
    }

    public function test_malformed_chapters_are_rejected(): void
    {
        $user = User::factory()->create();
        $job = $this->createJob($user);

        $response = $this->actingAs($user, 'sanctum')
            ->withHeaders($this->museHeaders())
            ->patchJson("/api/v1/muse/jobs/{$job['id']}/status", [
                'status' => 'Ready',
                'chapters' => [['start' => 10.0, 'end' => 5.0, 'title' => 'Backwards']],
            ]);
        // end <= start is dropped by the normaliser, never stored.
        // (The status response is the worker shape, which has no
        // chapters field — check the job itself.)
        $response->assertOk();
        $shown = $this->actingAs($user, 'sanctum')->getJson("/api/v1/jobs/{$job['id']}");
        $this->assertSame([], $shown->json('job.chapters'));

        $missing = $this->actingAs($user, 'sanctum')
            ->withHeaders($this->museHeaders())
            ->patchJson("/api/v1/muse/jobs/{$job['id']}/status", [
                'status' => 'Ready',
                'chapters' => [['start' => 0.0, 'end' => 10.0]],
            ]);
        $missing->assertStatus(422);
    }

    public function test_chapters_land_in_edl_and_fcpxml_exports(): void
    {
        $user = User::factory()->create();
        $job = $this->createJob($user);
        $this->createReadyClip($job);
        ProcessingJob::findOrFail($job['id'])->update(['chapters' => [
            ['start' => 9.0, 'end' => 29.0, 'title' => 'Opening Hook'],
            ['start' => 200.0, 'end' => 260.0, 'title' => 'Cut Out Bit'],
            ['start' => 5.0, 'end' => 15.0, 'title' => 'Runs Into Clip'],
        ]]);

        $edl = $this->actingAs($user, 'sanctum')->get("/api/v1/jobs/{$job['id']}/edl?format=edl");
        $edl->assertOk();
        $this->assertStringContainsString('* CHAPTER 00:00:09:00 Opening Hook', $edl->getContent());
        $this->assertStringContainsString('* CHAPTER 00:03:20:00 Cut Out Bit', $edl->getContent());

        $fcpxml = $this->actingAs($user, 'sanctum')->get("/api/v1/jobs/{$job['id']}/edl?format=fcpxml");
        $fcpxml->assertOk();
        // The 9s chapter falls inside the clip window (9–29s), so it
        // maps to sequence offset 0; the 200s chapter was cut out,
        // so it gets no marker at all. The 5s chapter starts before
        // the clip but runs into it, so its marker sits at the clip's
        // start — the first moment of that chapter in the sequence.
        $this->assertStringContainsString('<marker start="0/30s" duration="1/30s" value="Opening Hook"/>', $fcpxml->getContent());
        $this->assertStringContainsString('<marker start="0/30s" duration="1/30s" value="Runs Into Clip"/>', $fcpxml->getContent());
        $this->assertStringNotContainsString('Cut Out Bit', $fcpxml->getContent());
    }

    // --- Better multilingual + picked B-roll setting ---

    public function test_new_transcription_languages_validate(): void
    {
        $user = User::factory()->create();

        // Job creation is throttled at 6/minute, so the 7th code
        // runs as a second user.
        foreach (['es', 'fr', 'de', 'ar', 'ja', 'zh'] as $code) {
            $job = $this->createJob($user, ['captions_language' => $code]);
            $this->assertSame($code, $job['settings']['captions_language']);
        }
        $second = User::factory()->create();
        $job = $this->createJob($second, ['captions_language' => 'ps']);
        $this->assertSame('ps', $job['settings']['captions_language']);

        $bad = $this->actingAs($second, 'sanctum')->postJson('/api/v1/jobs', [
            'platform' => 'tiktok',
            'aspect_ratio' => '9:16',
            'clip_count' => 3,
            'duration_mode' => 'exact',
            'duration_seconds' => 30,
            'captions_language' => 'xx',
            'source_url' => 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        ]);
        $bad->assertStatus(422);
    }

    public function test_picked_broll_url_is_stored_on_the_job(): void
    {
        $user = User::factory()->create();
        $job = $this->createJob($user, [
            'b_roll' => true,
            'b_roll_video_url' => 'https://videos.pexels.com/video-files/123/123-uhd.mp4',
        ]);
        $this->assertTrue($job['settings']['b_roll']);
        $this->assertSame(
            'https://videos.pexels.com/video-files/123/123-uhd.mp4',
            $job['settings']['b_roll_video_url']
        );
    }

    // --- Stock Library: Pexels stock search ---

    public function test_stock_search_needs_a_saved_key(): void
    {
        $user = User::factory()->create();
        $response = $this->actingAs($user, 'sanctum')->getJson('/api/v1/library/stock?q=ocean');
        $response->assertStatus(422);
        $this->assertTrue($response->json('needs_key'));
    }

    public function test_stock_search_returns_curated_items(): void
    {
        $user = User::factory()->create();
        StockFootageSetting::create([
            'user_id' => $user->id,
            'api_key' => 'fake-pexels-key',
            'enabled' => true,
        ]);
        Http::fake([
            'api.pexels.com/*' => Http::response([
                'total_results' => 2,
                'videos' => [[
                    'id' => 42,
                    'url' => 'https://www.pexels.com/video/ocean-42/',
                    'image' => 'https://images.pexels.com/photos/42.jpg',
                    'duration' => 12,
                    'user' => ['name' => 'Jane Doe', 'url' => 'https://www.pexels.com/@jane'],
                    'video_files' => [
                        ['link' => 'https://videos.pexels.com/video-files/42/42-hd.mp4', 'file_type' => 'video/mp4', 'width' => 1280, 'height' => 720],
                        ['link' => 'https://videos.pexels.com/video-files/42/42-uhd.mp4', 'file_type' => 'video/mp4', 'width' => 3840, 'height' => 2160],
                        ['link' => 'https://videos.pexels.com/video-files/42/42-small.mp4', 'file_type' => 'video/mp4', 'width' => 640, 'height' => 360],
                    ],
                ]],
            ], 200),
        ]);

        $response = $this->actingAs($user, 'sanctum')->getJson('/api/v1/library/stock?q=ocean');
        $response->assertOk();
        $items = $response->json('items');
        $this->assertCount(1, $items);
        // Largest file at or under 1080p wins (720p here, not 2160p).
        $this->assertStringContainsString('42-hd.mp4', $items[0]['file_url']);
        $this->assertSame('Pexels License', $items[0]['license']);
        $this->assertTrue($items[0]['commercial_use_allowed']);
        $this->assertSame('Jane Doe', $items[0]['author']);
    }

    public function test_stock_search_bad_key_is_honest(): void
    {
        $user = User::factory()->create();
        StockFootageSetting::create([
            'user_id' => $user->id,
            'api_key' => 'bad-key',
            'enabled' => true,
        ]);
        Http::fake(['api.pexels.com/*' => Http::response([], 401)]);

        $response = $this->actingAs($user, 'sanctum')->getJson('/api/v1/library/stock?q=ocean');
        $response->assertStatus(422);
        $this->assertStringContainsString('401', $response->json('message'));
    }

    // --- Stock Library: Openverse music search ---

    public function test_music_search_returns_licensed_tracks_only(): void
    {
        $user = User::factory()->create();
        Http::fake([
            'api.openverse.org/*' => Http::response([
                'result_count' => 2,
                'results' => [
                    [
                        'id' => 'track-1', 'title' => 'Upbeat Morning',
                        'creator' => 'Alumo', 'duration' => 125000,
                        'url' => 'https://example.com/audio/upbeat.mp3',
                        'foreign_landing_url' => 'https://example.com/track/1',
                        'license' => 'by', 'license_version' => '4.0',
                        'license_url' => 'https://creativecommons.org/licenses/by/4.0/',
                        'provider' => 'jamendo',
                    ],
                    [
                        'id' => 'track-2', 'title' => 'No Licence Track',
                        'creator' => 'Nobody', 'duration' => 60000,
                        'url' => 'https://example.com/audio/nolic.mp3',
                        'license' => '', 'provider' => 'jamendo',
                    ],
                ],
            ], 200),
        ]);

        $response = $this->actingAs($user, 'sanctum')->getJson('/api/v1/library/music?q=upbeat');
        $response->assertOk();
        $items = $response->json('items');
        // The track with no licence is dropped, never offered.
        $this->assertCount(1, $items);
        $this->assertSame('Upbeat Morning', $items[0]['title']);
        $this->assertSame('by', $items[0]['license']);
        $this->assertSame('CC BY', $items[0]['license_name']);
        $this->assertTrue($items[0]['commercial_use_allowed']);
        $this->assertEquals(125.0, $items[0]['duration_seconds']);
    }

    public function test_music_search_unreachable_is_honest(): void
    {
        $user = User::factory()->create();
        Http::fake(['api.openverse.org/*' => Http::response([], 500)]);

        $response = $this->actingAs($user, 'sanctum')->getJson('/api/v1/library/music?q=upbeat');
        $response->assertStatus(502);
    }

    public function test_sfx_search_sends_no_category_to_openverse(): void
    {
        // 2026-12-04 SFX fix: the Studio Editor's SFX search sent
        // category=sound, which Openverse rejects with HTTP 400, and
        // category=sound_effect matches nothing (indexed audio records
        // carry no category). The SFX search is the same unfiltered
        // audio search — the query terms select sound effects — so the
        // backend must forward no category at all.
        $user = User::factory()->create();
        Http::fake([
            'api.openverse.org/*' => Http::response([
                'result_count' => 1,
                'results' => [
                    [
                        'id' => 'sfx-1', 'title' => 'Deep Whoosh #1',
                        'creator' => 'Someone', 'duration' => 3155,
                        'url' => 'https://example.com/audio/whoosh.mp3',
                        'foreign_landing_url' => 'https://example.com/track/sfx-1',
                        'license' => 'cc0', 'license_version' => '1.0',
                        'license_url' => 'https://creativecommons.org/publicdomain/zero/1.0/',
                        'provider' => 'freesound',
                    ],
                ],
            ], 200),
        ]);

        $response = $this->actingAs($user, 'sanctum')->getJson('/api/v1/library/music?q=whoosh');
        $response->assertOk();
        $items = $response->json('items');
        $this->assertCount(1, $items);
        $this->assertSame('Deep Whoosh #1', $items[0]['title']);
        $this->assertSame('cc0', $items[0]['license']);
        $this->assertEquals(3.2, $items[0]['duration_seconds']);
        Http::assertSent(function ($request) {
            return ! str_contains($request->url(), 'category=');
        });
    }

    // --- Stock Library: save / list / delete a track ---

    private function saveTrack(User $user, array $overrides = []): array
    {
        Http::fake([
            'example.com/*' => Http::response($this->realMp3Bytes(), 200, [
                'Content-Type' => 'audio/mpeg',
            ]),
        ]);
        $response = $this->actingAs($user, 'sanctum')->postJson('/api/v1/library/music/saved', array_merge([
            'audio_url' => 'https://example.com/audio/upbeat.mp3',
            'title' => 'Upbeat Morning',
            'creator' => 'Alumo',
            'license' => 'by',
            'license_url' => 'https://creativecommons.org/licenses/by/4.0/',
            'duration_seconds' => 125.0,
        ], $overrides));
        $response->assertStatus(201);

        return $response->json('track');
    }

    public function test_save_track_downloads_and_validates_audio(): void
    {
        $user = User::factory()->create();
        $track = $this->saveTrack($user);

        $this->assertSame('Upbeat Morning', $track['title']);
        $this->assertSame('CC BY', $track['license_name']);
        $this->assertTrue($track['commercial_use_allowed']);
        $this->assertStringContainsString('by Alumo is licensed under CC BY.', $track['attribution']);
        $this->assertDatabaseHas('library_music', ['id' => $track['id']]);
        $row = LibraryMusic::findOrFail($track['id']);
        $this->assertTrue(Storage::disk('local')->exists($row->local_path));

        $listed = $this->actingAs($user, 'sanctum')->getJson('/api/v1/library/music/saved');
        $listed->assertOk();
        $this->assertCount(1, $listed->json('tracks'));
    }

    public function test_save_track_rejects_http_and_private_hosts_and_non_audio(): void
    {
        $user = User::factory()->create();

        $http = $this->actingAs($user, 'sanctum')->postJson('/api/v1/library/music/saved', [
            'audio_url' => 'http://example.com/audio/upbeat.mp3',
            'title' => 'Plain HTTP', 'license' => 'by',
        ]);
        $http->assertStatus(422);

        $private = $this->actingAs($user, 'sanctum')->postJson('/api/v1/library/music/saved', [
            'audio_url' => 'https://127.0.0.1/audio/secret.mp3',
            'title' => 'Loopback', 'license' => 'by',
        ]);
        $private->assertStatus(422);

        Http::fake([
            'example.com/*' => Http::response('this is not audio at all', 200, [
                'Content-Type' => 'text/plain',
            ]),
        ]);
        $notAudio = $this->actingAs($user, 'sanctum')->postJson('/api/v1/library/music/saved', [
            'audio_url' => 'https://example.com/audio/fake.mp3',
            'title' => 'Fake', 'license' => 'by',
        ]);
        $notAudio->assertStatus(422);
        $this->assertDatabaseCount('library_music', 0);
    }

    public function test_saved_track_delete_is_owner_only_and_removes_the_file(): void
    {
        $user = User::factory()->create();
        $other = User::factory()->create();
        $track = $this->saveTrack($user);
        $row = LibraryMusic::findOrFail($track['id']);

        $foreign = $this->actingAs($other, 'sanctum')
            ->deleteJson("/api/v1/library/music/saved/{$track['id']}");
        $foreign->assertStatus(404);
        $this->assertTrue(Storage::disk('local')->exists($row->local_path));

        $deleted = $this->actingAs($user, 'sanctum')
            ->deleteJson("/api/v1/library/music/saved/{$track['id']}");
        $deleted->assertOk();
        $this->assertDatabaseMissing('library_music', ['id' => $track['id']]);
        $this->assertFalse(Storage::disk('local')->exists($row->local_path));
    }

    // --- Library track as a job's music bed ---

    public function test_library_track_becomes_the_jobs_music_bed(): void
    {
        $user = User::factory()->create();
        $track = $this->saveTrack($user);

        $job = $this->createJob($user, ['library_music_id' => $track['id']]);
        $this->assertSame('Upbeat Morning — Alumo', $job['music_bed_name']);
        $row = ProcessingJob::findOrFail($job['id']);
        $this->assertNotNull($row->music_bed_path);
        $this->assertTrue(Storage::disk('local')->exists($row->music_bed_path));
    }

    public function test_other_users_track_is_not_used_as_a_bed(): void
    {
        $user = User::factory()->create();
        $other = User::factory()->create();
        $track = $this->saveTrack($other);

        $job = $this->createJob($user, ['library_music_id' => $track['id']]);
        $this->assertNull($job['music_bed_name']);
    }
}
