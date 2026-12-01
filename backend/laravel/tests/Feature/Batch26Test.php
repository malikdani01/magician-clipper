<?php

namespace Tests\Feature;

use App\Models\Clip;
use App\Models\ConnectedAccount;
use App\Models\PlatformAppSetting;
use App\Models\ProcessingJob;
use App\Models\Project;
use App\Models\ScheduledPost;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Storage;
use Tests\TestCase;

/**
 * Batch 26 (2026-12-01) — Connected Accounts, posting queue
 * (Post now), bulk link jobs.
 *
 * Honesty rules tested here: a platform shows "not configured"
 * until the user's own developer-app credentials are saved, and
 * secrets are never returned; Connect refuses without those
 * credentials; an OAuth callback with a bad state never creates
 * an account; a Post-now attempt without an account, without
 * app credentials, or against a rejecting platform fails with
 * the exact reason recorded on the row — never a fake Posted;
 * a transport failure reaching the platform (proxy timeout)
 * is a failed row with the exact error, never a 500;
 * a bulk link request with one bad link creates zero jobs.
 */
class Batch26Test extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        Storage::fake('local');
    }

    private function frontendBase(): string
    {
        // Same rule as the controller under test: FRONTEND_URL
        // (first entry) wins, else the app URL.
        $raw = (string) (env('FRONTEND_URL') ?? '');
        $first = trim(explode(',', $raw)[0] ?? '');

        return $first !== '' ? rtrim($first, '/') : rtrim((string) config('app.url'), '/');
    }

    private function makeReadyClip(User $user, array $attrs = []): Clip
    {
        $project = Project::create([
            'user_id' => $user->id,
            'title' => 'Test project',
            'status' => Project::STATUS_DRAFT,
            'content_type' => 'general',
        ]);

        $job = ProcessingJob::create([
            'project_id' => $project->id,
            'user_id' => $user->id,
            'state' => ProcessingJob::STATE_COMPLETED,
            'stage' => 'Ready',
            'progress' => 100,
            'settings' => ['caption_style' => 'punchy'],
            'source_type' => 'link',
            'source_url' => 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        ]);

        $clip = Clip::create(array_merge([
            'project_id' => $project->id,
            'job_id' => $job->id,
            'title' => 'Clip 1',
            'status' => Clip::STATUS_READY,
            'start_seconds' => 0,
            'end_seconds' => 25,
            'duration_seconds' => 25,
            'output_path' => 'clips/test-'.$job->id.'.mp4',
            'file_size_bytes' => 12345,
        ], $attrs));

        // The real clip file, on the same disk the posting service
        // checks — without it Post now fails clip_file_missing.
        Storage::disk('local')->put($clip->output_path, 'fake-mp4-bytes');

        return $clip;
    }

    private function makeScheduledPost(User $user, Clip $clip, array $attrs = []): ScheduledPost
    {
        return ScheduledPost::create(array_merge([
            'user_id' => $user->id,
            'clip_id' => $clip->id,
            'platform' => 'tiktok',
            'scheduled_at' => now()->addHour(),
            'status' => ScheduledPost::STATUS_SCHEDULED,
        ], $attrs));
    }

    private function makeAccount(User $user, string $platform, array $attrs = []): ConnectedAccount
    {
        return ConnectedAccount::create(array_merge([
            'user_id' => $user->id,
            'platform' => $platform,
            'platform_user_id' => $platform.'-user-1',
            'account_name' => 'Test '.$platform,
            'account_handle' => '@test_'.$platform,
            'access_token' => 'test-access-token-'.$platform,
            'refresh_token' => 'test-refresh-token-'.$platform,
            'token_expires_at' => now()->addDay(),
            'scopes' => ['video.upload'],
            'status' => ConnectedAccount::STATUS_CONNECTED,
            'connected_at' => now(),
        ], $attrs));
    }

    private function makeAppSetting(User $user, string $platform): PlatformAppSetting
    {
        return PlatformAppSetting::create([
            'user_id' => $user->id,
            'platform' => $platform,
            'client_id' => 'test-client-id-'.$platform,
            'client_secret' => 'test-client-secret-'.$platform,
        ]);
    }

    private function bulkLinkPayload(array $urls): array
    {
        return [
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
            'source_urls' => $urls,
        ];
    }

    // --- Connected Accounts: honest "not configured" -----------

    public function test_connected_accounts_index_is_honestly_empty_for_a_new_user(): void
    {
        $user = User::factory()->create();

        $response = $this->actingAs($user, 'sanctum')->getJson('/api/v1/connected-accounts');

        $response->assertOk();
        $platforms = $response->json('platforms');
        $this->assertCount(2, $platforms);
        $this->assertSame('tiktok', $platforms[0]['platform']);
        $this->assertNull($platforms[0]['account']);
        $this->assertFalse($platforms[0]['app']['configured']);
        $this->assertStringContainsString('/api/v1/connected-accounts/tiktok/callback', $platforms[0]['app']['redirect_uri']);
        $this->assertSame('instagram', $platforms[1]['platform']);
        $this->assertNull($platforms[1]['account']);
        $this->assertFalse($platforms[1]['app']['configured']);
    }

    public function test_app_settings_are_saved_but_never_returned(): void
    {
        $user = User::factory()->create();

        $response = $this->actingAs($user, 'sanctum')->putJson(
            '/api/v1/connected-accounts/tiktok/app-settings',
            ['client_id' => 'my-client-id', 'client_secret' => 'my-super-secret'],
        );

        $response->assertOk();
        $this->assertTrue($response->json('app.has_client_id'));
        $this->assertTrue($response->json('app.has_client_secret'));
        $this->assertTrue($response->json('app.configured'));
        $this->assertStringNotContainsString('my-super-secret', $response->getContent());
        $this->assertStringNotContainsString('my-client-id', $response->getContent());

        $show = $this->actingAs($user, 'sanctum')->getJson('/api/v1/connected-accounts/tiktok/app-settings');
        $show->assertOk();
        $this->assertTrue($show->json('app.configured'));
        $this->assertStringNotContainsString('my-super-secret', $show->getContent());
    }

    public function test_connect_without_app_settings_is_422(): void
    {
        $user = User::factory()->create();

        $response = $this->actingAs($user, 'sanctum')
            ->getJson('/api/v1/connected-accounts/tiktok/connect');

        $response->assertStatus(422);
        $response->assertJsonPath('error', 'app_not_configured');
        $this->assertStringContainsString('not configured', $response->json('message'));
    }

    public function test_connect_with_app_settings_returns_the_platform_authorize_url(): void
    {
        $user = User::factory()->create();
        $this->makeAppSetting($user, 'tiktok');

        $response = $this->actingAs($user, 'sanctum')
            ->getJson('/api/v1/connected-accounts/tiktok/connect');

        $response->assertOk();
        $url = $response->json('redirect_url');
        $this->assertStringContainsString('tiktok.com/v2/auth/authorize', $url);
        $this->assertStringContainsString('client_key=test-client-id-tiktok', $url);
        $this->assertStringContainsString('video.upload', $url);
        $this->assertStringContainsString('state=', $url);
    }

    public function test_connect_with_unknown_platform_is_422(): void
    {
        $user = User::factory()->create();

        $this->actingAs($user, 'sanctum')
            ->getJson('/api/v1/connected-accounts/youtube/connect')
            ->assertStatus(422);
    }

    // --- OAuth callback ----------------------------------------

    public function test_callback_with_bad_state_never_creates_an_account(): void
    {
        $user = User::factory()->create();

        $response = $this->get('/api/v1/connected-accounts/tiktok/callback?code=abc&state=bogus-state');

        $response->assertRedirect($this->frontendBase().'/accounts?error=invalid_state');
        $this->assertSame(0, ConnectedAccount::where('user_id', $user->id)->count());
    }

    public function test_callback_with_valid_state_creates_a_tiktok_account(): void
    {
        $user = User::factory()->create();
        $this->makeAppSetting($user, 'tiktok');
        Cache::put('connected_account_oauth_state:test-state-1', [
            'user_id' => $user->id,
            'platform' => 'tiktok',
        ], now()->addMinutes(10));

        Http::fake([
            'open.tiktokapis.com/v2/oauth/token/*' => Http::response([
                'access_token' => 'tok-live-123',
                'expires_in' => 86400,
                'refresh_token' => 'refresh-live-123',
                'scope' => 'user.info.basic,video.upload',
                'open_id' => 'open-id-1',
            ], 200),
            'open.tiktokapis.com/v2/user/info/*' => Http::response([
                'data' => ['user' => ['open_id' => 'open-id-1', 'display_name' => 'Test Creator']],
            ], 200),
        ]);

        $response = $this->get('/api/v1/connected-accounts/tiktok/callback?code=test-code&state=test-state-1');

        $response->assertRedirect($this->frontendBase().'/accounts?connected=tiktok');

        $account = ConnectedAccount::where('user_id', $user->id)->where('platform', 'tiktok')->firstOrFail();
        $this->assertSame('open-id-1', $account->platform_user_id);
        $this->assertSame('Test Creator', $account->account_name);
        $this->assertSame(ConnectedAccount::STATUS_CONNECTED, $account->status);
        $this->assertSame('tok-live-123', $account->access_token);

        // The list endpoint never exposes the token.
        $list = $this->actingAs($user, 'sanctum')->getJson('/api/v1/connected-accounts');
        $list->assertOk();
        $this->assertStringNotContainsString('tok-live-123', $list->getContent());
        $this->assertSame('Test Creator', $list->json('platforms.0.account.account_name'));
    }

    public function test_callback_with_valid_state_creates_an_instagram_account(): void
    {
        $user = User::factory()->create();
        $this->makeAppSetting($user, 'instagram');
        Cache::put('connected_account_oauth_state:test-state-2', [
            'user_id' => $user->id,
            'platform' => 'instagram',
        ], now()->addMinutes(10));

        Http::fake([
            'api.instagram.com/oauth/access_token' => Http::response([
                'access_token' => 'short-token-1',
                'user_id' => 987654321,
            ], 200),
            'graph.instagram.com/access_token*' => Http::response([
                'access_token' => 'long-token-1',
                'expires_in' => 5184000,
            ], 200),
            'graph.instagram.com/me*' => Http::response([
                'id' => '987654321',
                'username' => 'testcreator',
            ], 200),
        ]);

        $response = $this->get('/api/v1/connected-accounts/instagram/callback?code=test-code&state=test-state-2');

        $response->assertRedirect($this->frontendBase().'/accounts?connected=instagram');

        $account = ConnectedAccount::where('user_id', $user->id)->where('platform', 'instagram')->firstOrFail();
        $this->assertSame('987654321', $account->platform_user_id);
        $this->assertSame('@testcreator', $account->account_handle);
        $this->assertSame('long-token-1', $account->access_token);
    }

    public function test_callback_with_failed_token_exchange_redirects_with_error(): void
    {
        $user = User::factory()->create();
        $this->makeAppSetting($user, 'tiktok');
        Cache::put('connected_account_oauth_state:test-state-3', [
            'user_id' => $user->id,
            'platform' => 'tiktok',
        ], now()->addMinutes(10));

        Http::fake([
            'open.tiktokapis.com/*' => Http::response(['error' => ['code' => 'invalid_grant', 'message' => 'bad code']], 400),
        ]);

        $response = $this->get('/api/v1/connected-accounts/tiktok/callback?code=bad-code&state=test-state-3');

        $response->assertRedirect($this->frontendBase().'/accounts?error=token_exchange_failed');
        $this->assertSame(0, ConnectedAccount::where('user_id', $user->id)->count());
    }

    public function test_disconnect_removes_the_account(): void
    {
        $user = User::factory()->create();
        $this->makeAccount($user, 'tiktok');

        $response = $this->actingAs($user, 'sanctum')
            ->deleteJson('/api/v1/connected-accounts/tiktok');

        $response->assertOk();
        $this->assertSame(0, ConnectedAccount::where('user_id', $user->id)->count());
    }

    // --- Posting queue: account picker --------------------------

    public function test_schedule_with_wrong_platform_account_is_422(): void
    {
        $user = User::factory()->create();
        $clip = $this->makeReadyClip($user);
        $igAccount = $this->makeAccount($user, 'instagram');

        $response = $this->actingAs($user, 'sanctum')->postJson('/api/v1/scheduled-posts', [
            'clip_id' => $clip->id,
            'platform' => 'tiktok',
            'scheduled_at' => now()->addHour()->toIso8601String(),
            'connected_account_id' => $igAccount->id,
        ]);

        $response->assertStatus(422);
        $this->assertSame(0, ScheduledPost::count());
    }

    public function test_schedule_with_another_users_account_is_forbidden(): void
    {
        $user = User::factory()->create();
        $other = User::factory()->create();
        $clip = $this->makeReadyClip($user);
        $otherAccount = $this->makeAccount($other, 'tiktok');

        $response = $this->actingAs($user, 'sanctum')->postJson('/api/v1/scheduled-posts', [
            'clip_id' => $clip->id,
            'platform' => 'tiktok',
            'scheduled_at' => now()->addHour()->toIso8601String(),
            'connected_account_id' => $otherAccount->id,
        ]);

        $response->assertStatus(403);
        $this->assertSame(0, ScheduledPost::count());
    }

    public function test_schedule_with_matching_account_attaches_it(): void
    {
        $user = User::factory()->create();
        $clip = $this->makeReadyClip($user);
        $account = $this->makeAccount($user, 'tiktok');

        $response = $this->actingAs($user, 'sanctum')->postJson('/api/v1/scheduled-posts', [
            'clip_id' => $clip->id,
            'platform' => 'tiktok',
            'scheduled_at' => now()->addHour()->toIso8601String(),
            'connected_account_id' => $account->id,
        ]);

        $response->assertCreated();
        $this->assertSame($account->id, $response->json('scheduled_post.connected_account_id'));
        $this->assertSame('@test_tiktok', $response->json('scheduled_post.connected_account.account_handle'));
    }

    // --- Post now -----------------------------------------------

    public function test_post_now_without_an_account_is_422_and_the_row_stays_scheduled(): void
    {
        $user = User::factory()->create();
        $clip = $this->makeReadyClip($user);
        $post = $this->makeScheduledPost($user, $clip);

        $response = $this->actingAs($user, 'sanctum')
            ->postJson("/api/v1/scheduled-posts/{$post->id}/post-now");

        $response->assertStatus(422);
        $response->assertJsonPath('error', 'account_not_connected');
        $this->assertSame(
            ScheduledPost::STATUS_SCHEDULED,
            $post->fresh()->status,
            'A refused Post now must not change the row.',
        );
    }

    public function test_post_now_with_account_but_no_app_settings_fails_honestly(): void
    {
        $user = User::factory()->create();
        $clip = $this->makeReadyClip($user);
        $account = $this->makeAccount($user, 'tiktok');
        $post = $this->makeScheduledPost($user, $clip, ['connected_account_id' => $account->id]);

        $response = $this->actingAs($user, 'sanctum')
            ->postJson("/api/v1/scheduled-posts/{$post->id}/post-now");

        $response->assertStatus(422);
        $response->assertJsonPath('error', 'app_not_configured');
        $fresh = $post->fresh();
        $this->assertSame(ScheduledPost::STATUS_FAILED, $fresh->status);
        $this->assertStringContainsString('developer app', (string) $fresh->post_error);
        $this->assertNotNull($fresh->post_attempted_at);
    }

    public function test_post_now_tiktok_success_marks_the_row_posted(): void
    {
        $user = User::factory()->create();
        $clip = $this->makeReadyClip($user);
        $account = $this->makeAccount($user, 'tiktok');
        $this->makeAppSetting($user, 'tiktok');
        $post = $this->makeScheduledPost($user, $clip, ['connected_account_id' => $account->id]);

        Http::fake([
            'open.tiktokapis.com/v2/post/publish/video/init/*' => Http::response([
                'data' => ['publish_id' => 'publish-abc-123'],
                'error' => ['code' => 'ok', 'message' => '', 'log_id' => 'x'],
            ], 200),
        ]);

        $response = $this->actingAs($user, 'sanctum')
            ->postJson("/api/v1/scheduled-posts/{$post->id}/post-now");

        $response->assertOk();
        $fresh = $post->fresh();
        $this->assertSame(ScheduledPost::STATUS_POSTED, $fresh->status);
        $this->assertSame('publish-abc-123', $fresh->post_reference);
        $this->assertNotNull($fresh->posted_at);
        $this->assertNull($fresh->post_error);

        // The TikTok call carried the token + the clip's public URL.
        Http::assertSent(function ($request) {
            return str_contains($request->url(), 'open.tiktokapis.com/v2/post/publish/video/init')
                && $request->header('Authorization')[0] === 'Bearer test-access-token-tiktok'
                && str_contains((string) $request->data()['source_info']['video_url'], '/api/v1/s/v1.');
        });
    }

    public function test_post_now_tiktok_rejection_marks_the_row_failed_with_the_exact_reason(): void
    {
        $user = User::factory()->create();
        $clip = $this->makeReadyClip($user);
        $account = $this->makeAccount($user, 'tiktok');
        $this->makeAppSetting($user, 'tiktok');
        $post = $this->makeScheduledPost($user, $clip, ['connected_account_id' => $account->id]);

        Http::fake([
            'open.tiktokapis.com/*' => Http::response([
                'data' => [],
                'error' => ['code' => 'video_url_invalid', 'message' => 'The video URL could not be fetched.', 'log_id' => 'x'],
            ], 400),
        ]);

        $response = $this->actingAs($user, 'sanctum')
            ->postJson("/api/v1/scheduled-posts/{$post->id}/post-now");

        $response->assertStatus(422);
        $response->assertJsonPath('error', 'post_failed');
        $fresh = $post->fresh();
        $this->assertSame(ScheduledPost::STATUS_FAILED, $fresh->status);
        $this->assertSame('The video URL could not be fetched.', $fresh->post_error);
    }

    public function test_post_now_tiktok_401_marks_the_account_token_expired(): void
    {
        $user = User::factory()->create();
        $clip = $this->makeReadyClip($user);
        $account = $this->makeAccount($user, 'tiktok');
        $this->makeAppSetting($user, 'tiktok');
        $post = $this->makeScheduledPost($user, $clip, ['connected_account_id' => $account->id]);

        Http::fake([
            'open.tiktokapis.com/*' => Http::response([
                'data' => [],
                'error' => ['code' => 'access_token_invalid', 'message' => 'Access token invalid.', 'log_id' => 'x'],
            ], 401),
        ]);

        $response = $this->actingAs($user, 'sanctum')
            ->postJson("/api/v1/scheduled-posts/{$post->id}/post-now");

        $response->assertStatus(422);
        $response->assertJsonPath('error', 'token_expired');
        $this->assertSame(ScheduledPost::STATUS_FAILED, $post->fresh()->status);
        $this->assertSame(
            ConnectedAccount::STATUS_TOKEN_EXPIRED,
            $account->fresh()->status,
            'A rejected token must flip the account so the page shows it.',
        );
    }

    public function test_post_now_tiktok_unreachable_is_a_failed_row_not_a_500(): void
    {
        // Regression (2026-12-01): the live proof run hit a proxy
        // CONNECT timeout to open.tiktokapis.com and the
        // ConnectionException escaped as a 500, leaving the row
        // 'scheduled' with no error recorded.
        $user = User::factory()->create();
        $clip = $this->makeReadyClip($user);
        $account = $this->makeAccount($user, 'tiktok');
        $this->makeAppSetting($user, 'tiktok');
        $post = $this->makeScheduledPost($user, $clip, ['connected_account_id' => $account->id]);

        Http::fake([
            'open.tiktokapis.com/*' => function () {
                throw new ConnectionException('cURL error 28: Proxy CONNECT aborted due to timeout');
            },
        ]);

        $response = $this->actingAs($user, 'sanctum')
            ->postJson("/api/v1/scheduled-posts/{$post->id}/post-now");

        $response->assertStatus(422);
        $response->assertJsonPath('error', 'post_failed');
        $fresh = $post->fresh();
        $this->assertSame(ScheduledPost::STATUS_FAILED, $fresh->status);
        $this->assertStringContainsString('could not be reached', (string) $fresh->post_error);
        $this->assertStringContainsString('cURL error 28', (string) $fresh->post_error);
        $this->assertNotNull($fresh->post_attempted_at);
        // The account itself stays connected — the token was never
        // judged, only the network failed.
        $this->assertSame(ConnectedAccount::STATUS_CONNECTED, $account->fresh()->status);
    }

    public function test_post_now_instagram_success_marks_the_row_posted(): void
    {
        $user = User::factory()->create();
        $clip = $this->makeReadyClip($user);
        $account = $this->makeAccount($user, 'instagram', ['platform_user_id' => '987654321']);
        $this->makeAppSetting($user, 'instagram');
        $post = $this->makeScheduledPost($user, $clip, [
            'platform' => 'instagram',
            'connected_account_id' => $account->id,
        ]);

        Http::fake([
            'graph.instagram.com/987654321/media' => Http::response(['id' => 'creation-1'], 200),
            'graph.instagram.com/987654321/media_publish' => Http::response(['id' => 'media-xyz-9'], 200),
        ]);

        $response = $this->actingAs($user, 'sanctum')
            ->postJson("/api/v1/scheduled-posts/{$post->id}/post-now");

        $response->assertOk();
        $fresh = $post->fresh();
        $this->assertSame(ScheduledPost::STATUS_POSTED, $fresh->status);
        $this->assertSame('media-xyz-9', $fresh->post_reference);
    }

    public function test_post_now_can_be_retried_from_failed(): void
    {
        $user = User::factory()->create();
        $clip = $this->makeReadyClip($user);
        $account = $this->makeAccount($user, 'tiktok');
        $this->makeAppSetting($user, 'tiktok');
        $post = $this->makeScheduledPost($user, $clip, ['connected_account_id' => $account->id]);

        // One fake that answers differently per call: the first
        // attempt gets a 500, the retry gets a success. (A second
        // Http::fake() for the same URL pattern never wins — the
        // first matching stub stays — so the two answers must live
        // in one fake.)
        $calls = 0;
        Http::fake(function () use (&$calls) {
            $calls++;
            if ($calls === 1) {
                return Http::response([
                    'data' => [],
                    'error' => ['code' => 'server_error', 'message' => 'TikTok is busy, try again.', 'log_id' => 'x'],
                ], 500);
            }

            return Http::response([
                'data' => ['publish_id' => 'publish-retry-1'],
                'error' => ['code' => 'ok', 'message' => '', 'log_id' => 'x'],
            ], 200);
        });
        $first = $this->actingAs($user, 'sanctum')
            ->postJson("/api/v1/scheduled-posts/{$post->id}/post-now");
        $first->assertStatus(422);
        $this->assertSame(ScheduledPost::STATUS_FAILED, $post->fresh()->status);

        $second = $this->actingAs($user, 'sanctum')
            ->postJson("/api/v1/scheduled-posts/{$post->id}/post-now");
        $second->assertOk();
        $this->assertSame(ScheduledPost::STATUS_POSTED, $post->fresh()->status);
        $this->assertSame('publish-retry-1', $post->fresh()->post_reference);
    }

    public function test_post_now_on_a_posted_row_is_422(): void
    {
        $user = User::factory()->create();
        $clip = $this->makeReadyClip($user);
        $account = $this->makeAccount($user, 'tiktok');
        $post = $this->makeScheduledPost($user, $clip, [
            'connected_account_id' => $account->id,
            'status' => ScheduledPost::STATUS_POSTED,
        ]);

        $this->actingAs($user, 'sanctum')
            ->postJson("/api/v1/scheduled-posts/{$post->id}/post-now")
            ->assertStatus(422);
    }

    // --- Bulk link jobs ------------------------------------------

    public function test_bulk_links_creates_one_job_per_link(): void
    {
        $user = User::factory()->create();

        $response = $this->actingAs($user, 'sanctum')->postJson(
            '/api/v1/jobs/bulk-links',
            $this->bulkLinkPayload([
                'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
                'https://www.tiktok.com/@tiktok/video/1234567890123456789',
            ]),
        );

        $response->assertCreated();
        $jobs = $response->json('jobs');
        $this->assertCount(2, $jobs);
        $this->assertSame('https://www.youtube.com/watch?v=dQw4w9WgXcQ', $jobs[0]['source_url']);
        $this->assertSame('https://www.tiktok.com/@tiktok/video/1234567890123456789', $jobs[1]['source_url']);
        $this->assertSame('link', $jobs[0]['source_type']);
        $this->assertSame('queued', $jobs[0]['state']);
        $this->assertSame(2, ProcessingJob::where('user_id', $user->id)->count());
    }

    public function test_bulk_links_with_one_bad_link_creates_zero_jobs(): void
    {
        $user = User::factory()->create();

        $response = $this->actingAs($user, 'sanctum')->postJson(
            '/api/v1/jobs/bulk-links',
            $this->bulkLinkPayload([
                'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
                'https://example.com/not-a-video',
            ]),
        );

        $response->assertStatus(422);
        $this->assertStringContainsString('example.com/not-a-video', $response->json('message'));
        $this->assertSame(0, ProcessingJob::where('user_id', $user->id)->count());
    }

    public function test_bulk_links_rejects_more_than_five_links(): void
    {
        $user = User::factory()->create();

        $response = $this->actingAs($user, 'sanctum')->postJson(
            '/api/v1/jobs/bulk-links',
            $this->bulkLinkPayload(array_fill(0, 6, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ')),
        );

        $response->assertStatus(422);
        $this->assertSame(0, ProcessingJob::where('user_id', $user->id)->count());
    }

    public function test_bulk_links_rejects_duplicate_links(): void
    {
        $user = User::factory()->create();

        $response = $this->actingAs($user, 'sanctum')->postJson(
            '/api/v1/jobs/bulk-links',
            $this->bulkLinkPayload([
                'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
                'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
            ]),
        );

        $response->assertStatus(422);
        $this->assertSame(0, ProcessingJob::where('user_id', $user->id)->count());
    }

    public function test_bulk_links_forbidden_in_another_users_project(): void
    {
        $user = User::factory()->create();
        $other = User::factory()->create();
        $project = Project::create([
            'user_id' => $other->id,
            'title' => 'Not mine',
            'status' => Project::STATUS_DRAFT,
            'content_type' => 'general',
        ]);

        $payload = $this->bulkLinkPayload(['https://www.youtube.com/watch?v=dQw4w9WgXcQ']);
        $payload['project_id'] = $project->id;

        $response = $this->actingAs($user, 'sanctum')->postJson('/api/v1/jobs/bulk-links', $payload);

        $response->assertStatus(403);
        $this->assertSame(0, ProcessingJob::where('user_id', $user->id)->count());
    }

    public function test_bulk_links_into_a_shared_project_put_all_jobs_there(): void
    {
        $user = User::factory()->create();
        $project = Project::create([
            'user_id' => $user->id,
            'title' => 'Bulk project',
            'status' => Project::STATUS_DRAFT,
            'content_type' => 'general',
        ]);

        $payload = $this->bulkLinkPayload([
            'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
            'https://youtu.be/dQw4w9WgXcQ',
        ]);
        $payload['project_id'] = $project->id;

        $response = $this->actingAs($user, 'sanctum')->postJson('/api/v1/jobs/bulk-links', $payload);

        $response->assertCreated();
        $jobs = $response->json('jobs');
        $this->assertCount(2, $jobs);
        $this->assertSame($project->id, $jobs[0]['project_id']);
        $this->assertSame($project->id, $jobs[1]['project_id']);
    }
}
