<?php

namespace Tests\Feature;

use App\Models\ChannelWatch;
use App\Models\Clip;
use App\Models\ClipRerender;
use App\Models\Notification;
use App\Models\Plan;
use App\Models\PlanRequest;
use App\Models\ProcessingJob;
use App\Models\Project;
use App\Models\PushSubscription;
use App\Models\ScheduledPost;
use App\Models\User;
use App\Models\UserPlan;
use App\Support\ChannelWatchService;
use App\Support\PushDispatcher;
use App\Support\PushSender;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Http;
use Minishlink\WebPush\VAPID;
use Tests\TestCase;

/**
 * Full notification coverage (2026-12-06).
 *
 * One test per newly-wired event type, proving the same contract
 * the job notifications already had: a bell row AND a push, the
 * exact body/reason, the correct tap URL, and owner-only scoping
 * (another subscribed user gets nothing). The sender is faked
 * (bound into the container) — no test ever touches a real push
 * service. The real encryption + HTTP path is proven separately
 * by the push-proof script.
 *
 * NOTE: this file's fake is named CoverageFakePushSender, not
 * FakePushSender — PushNotificationsTest already defines a
 * FakePushSender in this namespace and a second one would
 * collide when PHPUnit loads both files.
 */
class FullCoverageNotificationsTest extends TestCase
{
    use RefreshDatabase;

    private const MUSE_KEY = 'test-muse-key-1234567890abcdef';

    /** @var CoverageFakePushSender */
    private $fakeSender;

    protected function setUp(): void
    {
        parent::setUp();
        config(['app.muse_job_api_key' => self::MUSE_KEY]);
        $keys = VAPID::createVapidKeys();
        config([
            'services.vapid.public_key' => $keys['publicKey'],
            'services.vapid.private_key' => $keys['privateKey'],
            'services.vapid.subject' => 'https://example.test',
        ]);

        $this->fakeSender = new CoverageFakePushSender;
        $this->app->instance(PushSender::class, $this->fakeSender);
    }

    private function museHeaders(): array
    {
        return ['X-Muse-Api-Key' => self::MUSE_KEY];
    }

    private function makeUser(array $attrs = []): User
    {
        return User::factory()->create($attrs);
    }

    private function makeAdmin(): User
    {
        return User::factory()->admin()->create(['name' => 'Admin']);
    }

    private function makeProject(User $user): Project
    {
        return $user->projects()->create(['title' => 'coverage test']);
    }

    private function makeJob(User $user, string $state, ?string $bulkGroupId = null): ProcessingJob
    {
        return ProcessingJob::create([
            'project_id' => $this->makeProject($user)->id,
            'user_id' => $user->id,
            'bulk_group_id' => $bulkGroupId,
            'state' => $state,
        ]);
    }

    private function createSubscription(User $user, string $endpoint): PushSubscription
    {
        return PushSubscription::create([
            'user_id' => $user->id,
            'endpoint' => $endpoint,
            'p256dh' => 'BN-test-p256dh-key',
            'auth' => 'test-auth-token',
            'label' => 'Pixel 8 · Chrome',
        ]);
    }

    /** The one push payload the fake recorded (fails unless exactly one). */
    private function onlyPayload(): array
    {
        $this->assertCount(1, $this->fakeSender->calls);

        return json_decode($this->fakeSender->calls[0]['payload'], true);
    }

    private function bellRow(User $user, string $type): ?Notification
    {
        return Notification::where('user_id', $user->id)->where('type', $type)->first();
    }

    private function makePlan(): Plan
    {
        return Plan::create([
            'name' => 'Pro',
            'price_display' => 'Rs 499',
            'duration_days' => 30,
            'total_clips' => 100,
            'daily_clips' => 20,
            'max_export_quality' => '1080p',
            'features' => ['1080p export'],
            'active' => true,
        ]);
    }

    private function makeRerender(User $user, string $style = 'bold'): array
    {
        $job = $this->makeJob($user, ProcessingJob::STATE_COMPLETED);
        $clip = Clip::create([
            'project_id' => $job->project_id,
            'job_id' => $job->id,
            'title' => 'Clip',
            'start_seconds' => 0,
            'end_seconds' => 20,
            'duration_seconds' => 20,
            'status' => 'ready',
            'output_path' => 'clips/test.mp4',
        ]);
        $rerender = ClipRerender::create([
            'clip_id' => $clip->id,
            'user_id' => $user->id,
            'caption_style' => $style,
            'status' => ClipRerender::STATUS_PROCESSING,
        ]);

        return [$job, $clip, $rerender];
    }

    // --- Re-renders ---------------------------------------------------

    public function test_rerender_ready_via_status_endpoint_notifies_owner(): void
    {
        $user = $this->makeUser();
        $other = $this->makeUser();
        $this->createSubscription($user, 'https://push.example.test/endpoint-owner');
        $this->createSubscription($other, 'https://push.example.test/endpoint-other');
        [$job, $clip, $rerender] = $this->makeRerender($user, 'bold');

        $this->withHeaders($this->museHeaders())
            ->patchJson("/api/v1/muse/rerenders/{$rerender->id}/status", ['status' => 'ready'])
            ->assertOk();

        $row = $this->bellRow($user, Notification::TYPE_RERENDER_READY);
        $this->assertNotNull($row);
        $this->assertSame("Your re-rendered clip is ready — bold style.", $row->body);
        $this->assertSame("/jobs/{$job->id}", $row->link);
        $this->assertNull($this->bellRow($other, Notification::TYPE_RERENDER_READY));

        $payload = $this->onlyPayload();
        $this->assertSame('https://push.example.test/endpoint-owner', $this->fakeSender->calls[0]['endpoint']);
        $this->assertSame('Magician Clipper', $payload['title']);
        $this->assertSame("Your re-rendered clip is ready — bold style.", $payload['body']);
        $this->assertSame("/jobs/{$job->id}", $payload['data']['url']);
        $this->assertSame('/icons/icon-192.png', $payload['icon']);
    }

    public function test_rerender_failed_via_status_endpoint_carries_reason(): void
    {
        $user = $this->makeUser();
        $this->createSubscription($user, 'https://push.example.test/endpoint-owner');
        [$job, $clip, $rerender] = $this->makeRerender($user, 'neon');

        $this->withHeaders($this->museHeaders())
            ->patchJson("/api/v1/muse/rerenders/{$rerender->id}/status", [
                'status' => 'failed',
                'error_message' => 'Render crashed on frame 12.',
            ])
            ->assertOk();

        $row = $this->bellRow($user, Notification::TYPE_RERENDER_FAILED);
        $this->assertNotNull($row);
        $this->assertSame('Your clip re-render failed — Render crashed on frame 12.', $row->body);
        $this->assertSame("/jobs/{$job->id}", $row->link);

        $payload = $this->onlyPayload();
        $this->assertSame('Your clip re-render failed — Render crashed on frame 12.', $payload['body']);
        $this->assertSame("/jobs/{$job->id}", $payload['data']['url']);

        // A finished re-render cannot be reported again — no second
        // notification is possible from the status endpoint.
        $this->assertSame(1, Notification::where('type', Notification::TYPE_RERENDER_FAILED)->count());
    }

    public function test_rerender_ready_via_replace_clip_file_notifies_owner(): void
    {
        $user = $this->makeUser();
        $this->createSubscription($user, 'https://push.example.test/endpoint-owner');
        [$job, $clip, $rerender] = $this->makeRerender($user, 'neon');

        $replacement = new UploadedFile(
            base_path('../../demo/demo-source-3min.mp4'),
            'clip-neon.mp4',
            'video/mp4',
            null,
            true
        );
        $this->post(
            "/api/v1/muse/clips/{$clip->id}/file",
            ['file' => $replacement, 'rerender_id' => $rerender->id],
            $this->museHeaders()
        )->assertOk()->assertJsonPath('rerender.status', 'ready');

        $row = $this->bellRow($user, Notification::TYPE_RERENDER_READY);
        $this->assertNotNull($row);
        $this->assertSame("Your re-rendered clip is ready — neon style.", $row->body);

        $payload = $this->onlyPayload();
        $this->assertSame("/jobs/{$job->id}", $payload['data']['url']);
    }

    // --- Channel watches ----------------------------------------------

    private function youtubeRss(string $latestId = 'VID_NEW', string $latestTitle = 'New video title'): string
    {
        return <<<XML
        <?xml version="1.0" encoding="UTF-8"?>
        <feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns="http://www.w3.org/2005/Atom">
         <title>Test Channel</title>
         <entry><id>yt:video:{$latestId}</id><yt:videoId>{$latestId}</yt:videoId><title>{$latestTitle}</title><link rel="alternate" href="https://www.youtube.com/watch?v={$latestId}"/><published>2026-12-01T00:00:00+00:00</published></entry>
        </feed>
        XML;
    }

    private function watchSettings(): array
    {
        return [
            'platform' => 'tiktok',
            'aspect_ratio' => '9:16',
            'clip_count' => 3,
            'duration_mode' => 'exact',
            'duration_seconds' => 20,
            'captions_enabled' => false,
        ];
    }

    private function makeWatch(User $user, Project $project, array $overrides = []): ChannelWatch
    {
        return ChannelWatch::create(array_merge([
            'user_id' => $user->id,
            'project_id' => $project->id,
            'platform' => 'youtube',
            'channel_url' => 'https://www.youtube.com/@YouTube',
            'channel_ref' => 'UCBR8-60-B28hp2BmDPdntcQ',
            'channel_title' => 'Test Channel',
            'job_settings' => $this->watchSettings(),
            'check_interval_minutes' => 60,
            'status' => 'active',
        ], $overrides));
    }

    public function test_channel_watch_new_video_notifies_owner_with_job_link(): void
    {
        $user = $this->makeUser();
        $other = $this->makeUser();
        $this->createSubscription($user, 'https://push.example.test/endpoint-owner');
        $this->createSubscription($other, 'https://push.example.test/endpoint-other');
        $project = $this->makeProject($user);
        $watch = $this->makeWatch($user, $project);
        Http::fake([
            'www.youtube.com/*' => Http::response($this->youtubeRss(), 200, [
                'Content-Type' => 'application/xml',
            ]),
        ]);

        $result = ChannelWatchService::checkWatch($watch->fresh(), true);

        $this->assertSame('job_created', $result['reason']);
        $jobId = $result['created_job_id'];
        $this->assertNotNull($jobId);

        $row = $this->bellRow($user, Notification::TYPE_CHANNEL_WATCH_NEW_VIDEO);
        $this->assertNotNull($row);
        $this->assertSame(
            "New video on Test Channel — clipping started as Job #{$jobId}.",
            $row->body
        );
        $this->assertSame("/jobs/{$jobId}", $row->link);
        $this->assertNull($this->bellRow($other, Notification::TYPE_CHANNEL_WATCH_NEW_VIDEO));

        // The detection push is the only push: the job itself has
        // not started yet, so no job.started push exists.
        $payload = $this->onlyPayload();
        $this->assertSame("New video on Test Channel — clipping started as Job #{$jobId}.", $payload['body']);
        $this->assertSame("/jobs/{$jobId}", $payload['data']['url']);
    }

    public function test_channel_watch_job_failed_notifies_once_per_video(): void
    {
        // Daily limit 0: every job creation fails at the gate, so
        // the video is never marked seen and every check retries.
        $user = $this->makeUser(['daily_limit_override' => 0]);
        $this->createSubscription($user, 'https://push.example.test/endpoint-owner');
        $project = $this->makeProject($user);
        $watch = $this->makeWatch($user, $project);
        Http::fake([
            'www.youtube.com/*' => Http::response($this->youtubeRss(), 200, [
                'Content-Type' => 'application/xml',
            ]),
        ]);

        $first = ChannelWatchService::checkWatch($watch->fresh(), true);
        $this->assertSame('job_failed', $first['reason']);
        $second = ChannelWatchService::checkWatch($watch->fresh(), true);
        $this->assertSame('job_failed', $second['reason']);

        // Two failed checks, one notification: the retry must NOT
        // re-notify (dedupe_key = watch + video).
        $row = $this->bellRow($user, Notification::TYPE_CHANNEL_WATCH_FAILED);
        $this->assertNotNull($row);
        $this->assertStringContainsString('New video on Test Channel', $row->body);
        $this->assertStringContainsString('could not be created', $row->body);
        $this->assertStringContainsString('Daily limit reached', $row->body);
        $this->assertSame('/channel-watches', $row->link);
        $this->assertSame(1, Notification::where('type', Notification::TYPE_CHANNEL_WATCH_FAILED)->count());

        $payload = $this->onlyPayload();
        $this->assertSame('/channel-watches', $payload['data']['url']);
    }

    // --- Plans ----------------------------------------------------------

    public function test_plan_approved_notifies_user_with_end_date(): void
    {
        $admin = $this->makeAdmin();
        $user = $this->makeUser();
        $this->createSubscription($user, 'https://push.example.test/endpoint-owner');
        $plan = $this->makePlan();
        $request = PlanRequest::create([
            'user_id' => $user->id,
            'plan_id' => $plan->id,
            'status' => PlanRequest::STATUS_PENDING,
        ]);

        $this->actingAs($admin, 'sanctum')
            ->postJson("/api/v1/admin/plan-requests/{$request->id}/approve")
            ->assertOk();

        $userPlan = UserPlan::where('user_id', $user->id)->firstOrFail();
        $ends = $userPlan->ends_at->format('j M Y');

        $row = $this->bellRow($user, Notification::TYPE_PLAN_APPROVED);
        $this->assertNotNull($row);
        $this->assertSame("Your Pro plan is active until {$ends}.", $row->body);
        $this->assertSame('/plans', $row->link);

        $payload = $this->onlyPayload();
        $this->assertSame("Your Pro plan is active until {$ends}.", $payload['body']);
        $this->assertSame('/plans', $payload['data']['url']);
    }

    public function test_plan_declined_notifies_user_with_reason(): void
    {
        $admin = $this->makeAdmin();
        $user = $this->makeUser();
        $this->createSubscription($user, 'https://push.example.test/endpoint-owner');
        $plan = $this->makePlan();
        $request = PlanRequest::create([
            'user_id' => $user->id,
            'plan_id' => $plan->id,
            'status' => PlanRequest::STATUS_PENDING,
        ]);

        $this->actingAs($admin, 'sanctum')
            ->postJson("/api/v1/admin/plan-requests/{$request->id}/decline", [
                'reason' => 'Payment not confirmed.',
            ])
            ->assertOk();

        $row = $this->bellRow($user, Notification::TYPE_PLAN_DECLINED);
        $this->assertNotNull($row);
        $this->assertSame('Your Pro plan request was declined — Payment not confirmed.', $row->body);
        $this->assertSame('/plans', $row->link);

        $payload = $this->onlyPayload();
        $this->assertStringContainsString('Payment not confirmed.', $payload['body']);
        $this->assertSame('/plans', $payload['data']['url']);
    }

    public function test_plan_assigned_notifies_user_with_end_date(): void
    {
        $admin = $this->makeAdmin();
        $user = $this->makeUser();
        $this->createSubscription($user, 'https://push.example.test/endpoint-owner');
        $plan = $this->makePlan();

        $this->actingAs($admin, 'sanctum')
            ->postJson("/api/v1/admin/users/{$user->id}/plans", ['plan_id' => $plan->id])
            ->assertCreated();

        $userPlan = UserPlan::where('user_id', $user->id)->firstOrFail();
        $ends = $userPlan->ends_at->format('j M Y');

        $row = $this->bellRow($user, Notification::TYPE_PLAN_ASSIGNED);
        $this->assertNotNull($row);
        $this->assertSame("The admin gave you the Pro plan until {$ends}.", $row->body);
        $this->assertSame('/plans', $row->link);

        $payload = $this->onlyPayload();
        $this->assertSame("The admin gave you the Pro plan until {$ends}.", $payload['body']);
    }

    public function test_plan_revoked_notifies_user(): void
    {
        $admin = $this->makeAdmin();
        $user = $this->makeUser();
        $this->createSubscription($user, 'https://push.example.test/endpoint-owner');
        $plan = $this->makePlan();
        $userPlan = UserPlan::create([
            'user_id' => $user->id,
            'plan_id' => $plan->id,
            'starts_at' => now()->subDay(),
            'ends_at' => now()->addDays(29),
            'clips_used' => 0,
            'status' => UserPlan::STATUS_ACTIVE,
        ]);

        $this->actingAs($admin, 'sanctum')
            ->postJson("/api/v1/admin/user-plans/{$userPlan->id}/revoke")
            ->assertOk();

        $row = $this->bellRow($user, Notification::TYPE_PLAN_REVOKED);
        $this->assertNotNull($row);
        $this->assertSame("Your Pro plan was revoked by an admin — you're now on the Free plan.", $row->body);
        $this->assertSame('/plans', $row->link);

        $payload = $this->onlyPayload();
        $this->assertSame("Your Pro plan was revoked by an admin — you're now on the Free plan.", $payload['body']);
        $this->assertSame('/plans', $payload['data']['url']);
    }

    // --- Accounts -------------------------------------------------------

    public function test_account_suspended_notifies_user_why(): void
    {
        $admin = $this->makeAdmin();
        $user = $this->makeUser();
        $this->createSubscription($user, 'https://push.example.test/endpoint-owner');

        $this->actingAs($admin, 'sanctum')
            ->postJson("/api/v1/admin/users/{$user->id}/suspend")
            ->assertOk();

        $row = $this->bellRow($user, Notification::TYPE_ACCOUNT_SUSPENDED);
        $this->assertNotNull($row);
        $this->assertSame('Your account was suspended — contact the admin to restore access.', $row->body);
        $this->assertSame('/', $row->link);

        $payload = $this->onlyPayload();
        $this->assertSame('Your account was suspended — contact the admin to restore access.', $payload['body']);
        $this->assertSame('/', $payload['data']['url']);
    }

    public function test_account_activated_notifies_user(): void
    {
        $admin = $this->makeAdmin();
        $user = $this->makeUser(['suspended_at' => now()]);
        $this->createSubscription($user, 'https://push.example.test/endpoint-owner');

        $this->actingAs($admin, 'sanctum')
            ->postJson("/api/v1/admin/users/{$user->id}/activate")
            ->assertOk();

        $row = $this->bellRow($user, Notification::TYPE_ACCOUNT_ACTIVATED);
        $this->assertNotNull($row);
        $this->assertSame('Your account is active again — you can sign in.', $row->body);
        $this->assertSame('/', $row->link);

        $payload = $this->onlyPayload();
        $this->assertSame('Your account is active again — you can sign in.', $payload['body']);
    }

    public function test_password_reset_notifies_user_without_the_password(): void
    {
        $admin = $this->makeAdmin();
        $user = $this->makeUser();
        $this->createSubscription($user, 'https://push.example.test/endpoint-owner');

        $response = $this->actingAs($admin, 'sanctum')
            ->postJson("/api/v1/admin/users/{$user->id}/reset-password")
            ->assertOk();
        $temporary = $response->json('temporary_password');
        $this->assertNotEmpty($temporary);

        $row = $this->bellRow($user, Notification::TYPE_PASSWORD_RESET);
        $this->assertNotNull($row);
        $this->assertStringNotContainsString($temporary, $row->body);
        $this->assertSame('/login', $row->link);

        $payload = $this->onlyPayload();
        $this->assertStringNotContainsString($temporary, $payload['body']);
        $this->assertSame('/login', $payload['data']['url']);
    }

    // --- Broadcast --------------------------------------------------------

    public function test_broadcast_push_reaches_every_subscribed_recipient(): void
    {
        $admin = $this->makeAdmin();
        $alice = $this->makeUser();
        $bob = $this->makeUser();
        $this->createSubscription($alice, 'https://push.example.test/endpoint-alice');
        $this->createSubscription($bob, 'https://push.example.test/endpoint-bob');

        $this->actingAs($admin, 'sanctum')
            ->postJson('/api/v1/admin/notifications/broadcast', [
                'title' => 'Maintenance tonight',
                'message' => 'The panel is down 2–3 AM for maintenance.',
                'target' => 'all',
            ])
            ->assertOk();

        // Bell rows for everyone (admin included); pushes only to
        // the two subscribed browsers.
        $this->assertSame(3, Notification::where('type', Notification::TYPE_BROADCAST)->count());
        $this->assertCount(2, $this->fakeSender->calls);
        $endpoints = array_column($this->fakeSender->calls, 'endpoint');
        $this->assertContains('https://push.example.test/endpoint-alice', $endpoints);
        $this->assertContains('https://push.example.test/endpoint-bob', $endpoints);
        foreach ($this->fakeSender->calls as $call) {
            $payload = json_decode($call['payload'], true);
            $this->assertSame('Maintenance tonight', $payload['title']);
            $this->assertSame('The panel is down 2–3 AM for maintenance.', $payload['body']);
            $this->assertSame('/', $payload['data']['url']);
        }
    }

    // --- Bulk summary -----------------------------------------------------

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

    public function test_bulk_batch_sends_one_summary_not_per_job_pushes(): void
    {
        $user = $this->makeUser();
        $this->createSubscription($user, 'https://push.example.test/endpoint-owner');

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
        $groupId = ProcessingJob::findOrFail($jobs[0]['id'])->bulk_group_id;
        $this->assertNotNull($groupId);
        $this->assertSame($groupId, ProcessingJob::findOrFail($jobs[1]['id'])->bulk_group_id);

        // First job finishes (its started push is suppressed too).
        $this->withHeaders($this->museHeaders())
            ->patchJson("/api/v1/muse/jobs/{$jobs[0]['id']}/status", ['status' => 'Processing'])
            ->assertOk();
        $this->withHeaders($this->museHeaders())
            ->patchJson("/api/v1/muse/jobs/{$jobs[0]['id']}/status", ['status' => 'Ready'])
            ->assertOk();

        // One job still in flight: no summary yet, no per-job rows.
        $this->assertSame(0, Notification::count());
        $this->assertCount(0, $this->fakeSender->calls);

        // Second job fails: the batch is terminal now.
        $this->withHeaders($this->museHeaders())
            ->patchJson("/api/v1/muse/jobs/{$jobs[1]['id']}/status", [
                'status' => 'Failed',
                'error_reason' => 'yt-dlp could not download the source.',
            ])
            ->assertOk();

        $this->assertSame(0, Notification::where('type', Notification::TYPE_JOB_READY)->count());
        $this->assertSame(0, Notification::where('type', Notification::TYPE_JOB_FAILED)->count());
        $this->assertSame(0, Notification::where('type', Notification::TYPE_JOB_STARTED)->count());

        $row = $this->bellRow($user, Notification::TYPE_BULK_FINISHED);
        $this->assertNotNull($row);
        $this->assertSame(
            '2 links finished — 1 clips ready, 1 failed. First failure: yt-dlp could not download the source.',
            $row->body
        );
        $this->assertSame('/jobs', $row->link);
        $this->assertSame(1, Notification::count());

        $payload = $this->onlyPayload();
        $this->assertSame('Magician Clipper', $payload['title']);
        $this->assertSame(
            '2 links finished — 1 clips ready, 1 failed. First failure: yt-dlp could not download the source.',
            $payload['body']
        );
        $this->assertSame('/jobs', $payload['data']['url']);
    }

    public function test_single_link_bulk_keeps_per_job_notifications(): void
    {
        $user = $this->makeUser();
        $this->createSubscription($user, 'https://push.example.test/endpoint-owner');

        $response = $this->actingAs($user, 'sanctum')->postJson(
            '/api/v1/jobs/bulk-links',
            $this->bulkLinkPayload(['https://www.youtube.com/watch?v=dQw4w9WgXcQ']),
        );
        $response->assertCreated();
        $jobId = $response->json('jobs.0.id');

        $this->withHeaders($this->museHeaders())
            ->patchJson("/api/v1/muse/jobs/{$jobId}/status", ['status' => 'Ready'])
            ->assertOk();

        $this->assertNotNull($this->bellRow($user, Notification::TYPE_JOB_READY));
        $this->assertNull($this->bellRow($user, Notification::TYPE_BULK_FINISHED));
        $payload = $this->onlyPayload();
        $this->assertSame('job.ready', $payload['event']);
    }

    // --- Due posts + plan expiry ------------------------------------------

    public function test_due_scheduled_post_reminds_once(): void
    {
        $user = $this->makeUser();
        $this->createSubscription($user, 'https://push.example.test/endpoint-owner');
        $job = $this->makeJob($user, ProcessingJob::STATE_COMPLETED);
        $clip = Clip::create([
            'project_id' => $job->project_id,
            'job_id' => $job->id,
            'title' => 'My viral clip',
            'start_seconds' => 0,
            'end_seconds' => 20,
            'duration_seconds' => 20,
            'status' => 'ready',
            'output_path' => 'clips/test.mp4',
        ]);
        $post = ScheduledPost::create([
            'user_id' => $user->id,
            'clip_id' => $clip->id,
            'platform' => 'tiktok',
            'scheduled_at' => now()->subHour(),
            'status' => ScheduledPost::STATUS_SCHEDULED,
        ]);

        $this->withHeaders($this->museHeaders())
            ->postJson('/api/v1/muse/scheduled-posts/check-due')
            ->assertOk()
            ->assertJsonPath('due_posts_reminded', 1);

        $row = $this->bellRow($user, Notification::TYPE_POST_DUE);
        $this->assertNotNull($row);
        $this->assertSame(
            'Your scheduled post is due — My viral clip on TikTok is ready to post.',
            $row->body
        );
        $this->assertSame('/schedule', $row->link);
        $this->assertNotNull($post->fresh()->reminded_at);

        $payload = $this->onlyPayload();
        $this->assertSame('/schedule', $payload['data']['url']);

        // Second sweep: already reminded — no duplicate. (The
        // endpoint is throttled 1/min, so the throttle is lifted
        // for this second call — the sweep logic, not the throttle,
        // is what is being proven here.)
        $this->withoutMiddleware();
        $this->withHeaders($this->museHeaders())
            ->postJson('/api/v1/muse/scheduled-posts/check-due')
            ->assertOk()
            ->assertJsonPath('due_posts_reminded', 0);
        $this->assertSame(1, Notification::where('type', Notification::TYPE_POST_DUE)->count());
        $this->assertCount(1, $this->fakeSender->calls);
    }

    public function test_expired_plan_flips_and_notifies_once(): void
    {
        $user = $this->makeUser();
        $this->createSubscription($user, 'https://push.example.test/endpoint-owner');
        $plan = $this->makePlan();
        $userPlan = UserPlan::create([
            'user_id' => $user->id,
            'plan_id' => $plan->id,
            'starts_at' => now()->subDays(31),
            'ends_at' => now()->subDay(),
            'clips_used' => 0,
            'status' => UserPlan::STATUS_ACTIVE,
        ]);

        $this->withHeaders($this->museHeaders())
            ->postJson('/api/v1/muse/scheduled-posts/check-due')
            ->assertOk()
            ->assertJsonPath('plans_expired', 1);

        $this->assertSame(UserPlan::STATUS_EXPIRED, $userPlan->fresh()->status);
        $row = $this->bellRow($user, Notification::TYPE_PLAN_EXPIRED);
        $this->assertNotNull($row);
        $this->assertSame("Your Pro plan expired — you're now on the Free plan.", $row->body);
        $this->assertSame('/plans', $row->link);

        $payload = $this->onlyPayload();
        $this->assertSame('/plans', $payload['data']['url']);

        // Second sweep: already expired — no duplicate. (Throttle
        // lifted for this call, as above — the sweep logic is what
        // is being proven.)
        $this->withoutMiddleware();
        $this->withHeaders($this->museHeaders())
            ->postJson('/api/v1/muse/scheduled-posts/check-due')
            ->assertOk()
            ->assertJsonPath('plans_expired', 0);
        $this->assertSame(1, Notification::where('type', Notification::TYPE_PLAN_EXPIRED)->count());
        $this->assertCount(1, $this->fakeSender->calls);
    }

    public function test_bridge_poll_calls_both_checks_in_the_same_minute(): void
    {
        // Throttle-collision regression (2026-12-07): both 1/min Muse
        // endpoints used the bare `throttle:1,1`, and Laravel keys
        // that bucket by domain + IP — NOT by route — so the two
        // routes shared ONE token. The bridge poll calls
        // channel-watches/check first and check-due second, seconds
        // apart, from the same egress IP, so check-due ALWAYS got
        // 429 (565 attempts in the worker log, 563 x 429, zero
        // successes since f662482) and the due-post reminders +
        // plan-expiry sweep never ran. Each endpoint now has its own
        // named 1/min limiter, so the poll's two calls in the same
        // minute must BOTH succeed — the second must NOT 429.
        $this->withHeaders($this->museHeaders())
            ->postJson('/api/v1/muse/channel-watches/check')
            ->assertOk()
            ->assertJsonPath('checked', 0);

        $this->withHeaders($this->museHeaders())
            ->postJson('/api/v1/muse/scheduled-posts/check-due')
            ->assertOk()
            ->assertJsonPath('due_posts_reminded', 0)
            ->assertJsonPath('plans_expired', 0);
    }
}

/**
 * Test double for PushSender: records every send and returns a
 * canned outcome instead of touching a push service. (Named
 * CoverageFakePushSender to avoid colliding with the
 * FakePushSender in PushNotificationsTest.)
 */
class CoverageFakePushSender extends PushSender
{
    /** @var array<int, array{endpoint: string, payload: string}> */
    public array $calls = [];

    /** @var array{success: bool, expired: bool, reason: string|null} */
    public array $next = ['success' => true, 'expired' => false, 'reason' => null];

    public function send(
        string $endpoint,
        string $p256dh,
        string $auth,
        string $payload,
        array $vapid,
    ): array {
        $this->calls[] = ['endpoint' => $endpoint, 'payload' => $payload];

        return $this->next;
    }
}
