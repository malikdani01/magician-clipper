<?php

namespace Tests\Feature;

use App\Models\Clip;
use App\Models\Notification;
use App\Models\ProcessingJob;
use App\Models\Project;
use App\Models\PushDelivery;
use App\Models\PushSubscription;
use App\Models\User;
use App\Support\PushDispatcher;
use App\Support\PushSender;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Minishlink\WebPush\VAPID;
use Tests\TestCase;

/**
 * Web Push notifications (2026-12-02).
 *
 * - Subscription endpoints: subscribe/upsert/unsubscribe/list/
 *   delete, all scoped to the signed-in user; another user's
 *   subscription is invisible (404) and can never be deleted.
 * - Dispatch on all four job transitions (started / ready /
 *   failed / cancelled) through the same worker status endpoint
 *   that creates the in-app rows, plus the user-cancel path that
 *   never reaches the worker.
 * - Dedupe: one push per (job, event) even when the transition is
 *   reported twice or the dispatcher is called twice directly.
 * - Dead endpoints (410/404) are pruned; a failing sender never
 *   breaks the job transition; with no VAPID keys configured the
 *   dispatcher is a silent no-op.
 *
 * The sender is faked (bound into the container) — no test ever
 * touches a real push service. The real encryption + HTTP path is
 * proven separately by the push-proof script, not by this suite.
 */
class PushNotificationsTest extends TestCase
{
    use RefreshDatabase;

    private const MUSE_KEY = 'test-muse-key-1234567890abcdef';

    /** @var FakePushSender */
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

        $this->fakeSender = new FakePushSender;
        $this->app->instance(PushSender::class, $this->fakeSender);
    }

    private function museHeaders(): array
    {
        return ['X-Muse-Api-Key' => self::MUSE_KEY];
    }

    private function makeUser(): User
    {
        return User::factory()->create();
    }

    private function makeJob(User $user, string $state): ProcessingJob
    {
        $project = Project::create([
            'user_id' => $user->id,
            'title' => 'push test',
            'status' => Project::STATUS_PROCESSING,
        ]);

        return ProcessingJob::create([
            'project_id' => $project->id,
            'user_id' => $user->id,
            'state' => $state,
        ]);
    }

    private function makeClip(ProcessingJob $job, float $score): Clip
    {
        return Clip::create([
            'project_id' => $job->project_id,
            'job_id' => $job->id,
            'title' => 'Clip',
            'start_seconds' => 0,
            'end_seconds' => 20,
            'duration_seconds' => 20,
            'status' => 'ready',
            'output_path' => 'clips/test.mp4',
            'score' => $score,
        ]);
    }

    private function subscribe(User $user, string $endpoint = 'https://push.example.test/endpoint-1'): array
    {
        return [
            'endpoint' => $endpoint,
            'keys' => ['p256dh' => 'BN-test-p256dh-key', 'auth' => 'test-auth-token'],
            'label' => 'Pixel 8 · Chrome',
        ];
    }

    private function createSubscription(User $user, string $endpoint = 'https://push.example.test/endpoint-1'): PushSubscription
    {
        return PushSubscription::create([
            'user_id' => $user->id,
            'endpoint' => $endpoint,
            'p256dh' => 'BN-test-p256dh-key',
            'auth' => 'test-auth-token',
            'label' => 'Pixel 8 · Chrome',
        ]);
    }

    // --- Public key ---------------------------------------------------

    public function test_public_key_returns_configured_key(): void
    {
        $user = $this->makeUser();

        $this->actingAs($user, 'sanctum')
            ->getJson('/api/v1/push/vapid-public-key')
            ->assertOk()
            ->assertJsonStructure(['public_key']);
    }

    public function test_public_key_is_503_when_vapid_not_configured(): void
    {
        config([
            'services.vapid.public_key' => null,
            'services.vapid.private_key' => null,
            'services.vapid.subject' => null,
        ]);
        $user = $this->makeUser();

        $this->actingAs($user, 'sanctum')
            ->getJson('/api/v1/push/vapid-public-key')
            ->assertStatus(503)
            ->assertJsonPath('error', 'vapid_not_configured');
    }

    // --- Subscribe / list / unsubscribe / delete ----------------------

    public function test_subscribe_creates_and_upserts_by_endpoint(): void
    {
        $user = $this->makeUser();

        $this->actingAs($user, 'sanctum')
            ->postJson('/api/v1/push/subscriptions', $this->subscribe($user))
            ->assertCreated()
            ->assertJsonPath('subscription.endpoint', 'https://push.example.test/endpoint-1');
        $this->assertSame(1, PushSubscription::count());

        // Same browser subscribes again: no duplicate row, keys updated.
        $again = $this->subscribe($user);
        $again['keys']['auth'] = 'rotated-auth-token';
        $this->actingAs($user, 'sanctum')
            ->postJson('/api/v1/push/subscriptions', $again)
            ->assertOk();
        $this->assertSame(1, PushSubscription::count());
        $this->assertSame(
            'rotated-auth-token',
            PushSubscription::first()->auth,
        );
    }

    public function test_subscribe_requires_keys_and_valid_endpoint(): void
    {
        $user = $this->makeUser();

        $this->actingAs($user, 'sanctum')
            ->postJson('/api/v1/push/subscriptions', [
                'endpoint' => 'not-a-url',
                'keys' => ['p256dh' => 'x'],
            ])
            ->assertStatus(422);
        $this->assertSame(0, PushSubscription::count());
    }

    public function test_subscribe_never_returns_encryption_keys(): void
    {
        $user = $this->makeUser();

        $this->actingAs($user, 'sanctum')
            ->postJson('/api/v1/push/subscriptions', $this->subscribe($user))
            ->assertCreated()
            ->assertJsonMissing(['p256dh' => 'BN-test-p256dh-key'])
            ->assertJsonMissing(['auth' => 'test-auth-token']);
    }

    public function test_list_and_delete_are_scoped_to_my_subscriptions(): void
    {
        $me = $this->makeUser();
        $other = $this->makeUser();
        $mine = $this->createSubscription($me);
        $theirs = $this->createSubscription($other, 'https://push.example.test/endpoint-2');

        // I see only mine.
        $this->actingAs($me, 'sanctum')
            ->getJson('/api/v1/push/subscriptions')
            ->assertOk()
            ->assertJsonCount(1, 'subscriptions')
            ->assertJsonPath('subscriptions.0.id', $mine->id);

        // Theirs is invisible: delete answers 404 and the row survives.
        $this->actingAs($me, 'sanctum')
            ->deleteJson("/api/v1/push/subscriptions/{$theirs->id}")
            ->assertNotFound();
        $this->assertNotNull(PushSubscription::find($theirs->id));

        // Mine deletes.
        $this->actingAs($me, 'sanctum')
            ->deleteJson("/api/v1/push/subscriptions/{$mine->id}")
            ->assertOk();
        $this->assertNull(PushSubscription::find($mine->id));
    }

    public function test_unsubscribe_by_endpoint_removes_only_mine(): void
    {
        $me = $this->makeUser();
        $other = $this->makeUser();
        $this->createSubscription($me);
        $this->createSubscription($other, 'https://push.example.test/endpoint-2');

        // Their endpoint: 404, nothing deleted.
        $this->actingAs($me, 'sanctum')
            ->postJson('/api/v1/push/subscriptions/unsubscribe', [
                'endpoint' => 'https://push.example.test/endpoint-2',
            ])
            ->assertNotFound();
        $this->assertSame(2, PushSubscription::count());

        // Mine: gone.
        $this->actingAs($me, 'sanctum')
            ->postJson('/api/v1/push/subscriptions/unsubscribe', [
                'endpoint' => 'https://push.example.test/endpoint-1',
            ])
            ->assertOk();
        $this->assertSame(1, PushSubscription::count());

        // Again: 404, not an error for the caller to fear.
        $this->actingAs($me, 'sanctum')
            ->postJson('/api/v1/push/subscriptions/unsubscribe', [
                'endpoint' => 'https://push.example.test/endpoint-1',
            ])
            ->assertNotFound();
    }

    // --- Dispatch on transitions --------------------------------------

    public function test_started_push_on_first_processing_report(): void
    {
        $user = $this->makeUser();
        $this->createSubscription($user);
        $job = $this->makeJob($user, ProcessingJob::STATE_QUEUED);

        $this->withHeaders($this->museHeaders())
            ->patchJson("/api/v1/muse/jobs/{$job->id}/status", ['status' => 'Processing'])
            ->assertOk();

        $this->assertCount(1, $this->fakeSender->calls);
        $payload = json_decode($this->fakeSender->calls[0]['payload'], true);
        $this->assertSame('Magician Clipper', $payload['title']);
        $this->assertStringContainsString("Job #{$job->id}", $payload['body']);
        $this->assertStringContainsString('being made now', $payload['body']);
        $this->assertSame("clipper-job-{$job->id}", $payload['tag']);
        $this->assertSame("/jobs/{$job->id}", $payload['data']['url']);
        $this->assertSame('job.started', $payload['event']);
        // The phone shows the app logo with the notification.
        $this->assertSame('/icons/icon-192.png', $payload['icon']);
        $this->assertSame('/icons/icon-192.png', $payload['badge']);
        $this->assertSame(1, PushDelivery::count());
        // The bell gets a started row too (2026-12-06: every event
        // has a bell row now, not just ready/failed).
        $this->assertSame(1, Notification::count());
        $started = Notification::firstOrFail();
        $this->assertSame('job_started', $started->type);
        $this->assertSame("Job #{$job->id} started", $started->title);
        $this->assertSame("/jobs/{$job->id}", $started->link);
    }

    public function test_ready_push_carries_clip_count_and_best_viral_score(): void
    {
        $user = $this->makeUser();
        $this->createSubscription($user);
        $job = $this->makeJob($user, ProcessingJob::STATE_RENDERING);
        $this->makeClip($job, 0.64);
        $this->makeClip($job, 0.71);

        $this->withHeaders($this->museHeaders())
            ->patchJson("/api/v1/muse/jobs/{$job->id}/status", ['status' => 'Ready'])
            ->assertOk();

        $this->assertCount(1, $this->fakeSender->calls);
        $payload = json_decode($this->fakeSender->calls[0]['payload'], true);
        $this->assertStringContainsString('2 clips', $payload['body']);
        $this->assertStringContainsString('best viral score 71', $payload['body']);
        $this->assertSame('job.ready', $payload['event']);
    }

    public function test_failed_push_carries_exact_error_reason(): void
    {
        $user = $this->makeUser();
        $this->createSubscription($user);
        $job = $this->makeJob($user, ProcessingJob::STATE_RENDERING);

        $this->withHeaders($this->museHeaders())
            ->patchJson("/api/v1/muse/jobs/{$job->id}/status", [
                'status' => 'Failed',
                'error_reason' => 'yt-dlp failed for URL: ERROR: [youtube] 4OP84FPNnK0: Requested format is not available.',
            ])
            ->assertOk();

        $this->assertCount(1, $this->fakeSender->calls);
        $payload = json_decode($this->fakeSender->calls[0]['payload'], true);
        $this->assertStringContainsString('failed', $payload['body']);
        $this->assertStringContainsString('Requested format is not available', $payload['body']);
        $this->assertSame('job.failed', $payload['event']);
    }

    public function test_cancelled_push_on_worker_finalised_cancel(): void
    {
        $user = $this->makeUser();
        $this->createSubscription($user);
        $job = $this->makeJob($user, ProcessingJob::STATE_CANCELLING);
        // The reason was stored when the user asked for the cancel
        // (2026-12-06 audit gap: the worker-finalised path used to
        // push with no reason at all).
        $job->update(['cancellation_reason' => 'You cancelled this job.']);

        $this->withHeaders($this->museHeaders())
            ->patchJson("/api/v1/muse/jobs/{$job->id}/status", ['status' => 'Cancelled'])
            ->assertOk();

        $this->assertCount(1, $this->fakeSender->calls);
        $payload = json_decode($this->fakeSender->calls[0]['payload'], true);
        $this->assertStringContainsString('cancelled', $payload['body']);
        $this->assertStringContainsString('You cancelled this job', $payload['body']);
        $this->assertSame('job.cancelled', $payload['event']);
        // The bell row carries the same reason.
        $this->assertSame(1, Notification::count());
        $this->assertSame('job_cancelled', Notification::firstOrFail()->type);
        $this->assertSame('You cancelled this job.', Notification::firstOrFail()->body);
    }

    public function test_user_cancel_of_queued_job_pushes_immediately(): void
    {
        $user = $this->makeUser();
        $this->createSubscription($user);
        $job = $this->makeJob($user, ProcessingJob::STATE_QUEUED);

        $this->actingAs($user, 'sanctum')
            ->postJson("/api/v1/jobs/{$job->id}/cancel")
            ->assertOk();
        $this->assertSame(ProcessingJob::STATE_CANCELLED, $job->fresh()->state);

        $this->assertCount(1, $this->fakeSender->calls);
        $payload = json_decode($this->fakeSender->calls[0]['payload'], true);
        $this->assertSame('job.cancelled', $payload['event']);
        $this->assertStringContainsString('You cancelled this job', $payload['body']);
        // The bell row is created at the same transition.
        $this->assertSame(1, Notification::count());
        $this->assertSame('job_cancelled', Notification::firstOrFail()->type);
    }

    public function test_admin_cancel_push_and_bell_carry_admin_reason(): void
    {
        $owner = $this->makeUser();
        $admin = User::factory()->admin()->create();
        $this->createSubscription($owner);
        $job = $this->makeJob($owner, ProcessingJob::STATE_QUEUED);

        $this->actingAs($admin, 'sanctum')
            ->postJson("/api/v1/admin/jobs/{$job->id}/cancel")
            ->assertOk();
        $this->assertSame(ProcessingJob::STATE_CANCELLED, $job->fresh()->state);
        $this->assertSame('Cancelled by an admin.', $job->fresh()->cancellation_reason);

        $this->assertCount(1, $this->fakeSender->calls);
        $payload = json_decode($this->fakeSender->calls[0]['payload'], true);
        $this->assertSame('job.cancelled', $payload['event']);
        $this->assertStringContainsString('Cancelled by an admin', $payload['body']);
        $this->assertSame(1, Notification::count());
        $this->assertSame('Cancelled by an admin.', Notification::firstOrFail()->body);
    }

    public function test_worker_finalised_cancel_without_stored_reason_falls_back_neutrally(): void
    {
        $user = $this->makeUser();
        $this->createSubscription($user);
        // A job cancelled before the reason column existed (or by
        // any path that did not store one) still pushes + bells —
        // with a neutral reason, never a bare "was cancelled".
        $job = $this->makeJob($user, ProcessingJob::STATE_CANCELLING);

        $this->withHeaders($this->museHeaders())
            ->patchJson("/api/v1/muse/jobs/{$job->id}/status", ['status' => 'Cancelled'])
            ->assertOk();

        $this->assertCount(1, $this->fakeSender->calls);
        $payload = json_decode($this->fakeSender->calls[0]['payload'], true);
        $this->assertStringContainsString('Cancelled before it finished', $payload['body']);
        $this->assertSame('Cancelled before it finished.', Notification::firstOrFail()->body);
    }

    public function test_push_goes_to_job_owner_only(): void
    {
        $owner = $this->makeUser();
        $other = $this->makeUser();
        $this->createSubscription($owner);
        $this->createSubscription($other, 'https://push.example.test/endpoint-2');
        $job = $this->makeJob($owner, ProcessingJob::STATE_QUEUED);

        $this->withHeaders($this->museHeaders())
            ->patchJson("/api/v1/muse/jobs/{$job->id}/status", ['status' => 'Processing'])
            ->assertOk();

        $this->assertCount(1, $this->fakeSender->calls);
        $this->assertSame(
            'https://push.example.test/endpoint-1',
            $this->fakeSender->calls[0]['endpoint'],
        );
    }

    // --- Dedupe, pruning, failure safety ------------------------------

    public function test_repeat_transition_report_sends_no_second_push(): void
    {
        $user = $this->makeUser();
        $this->createSubscription($user);
        $job = $this->makeJob($user, ProcessingJob::STATE_RENDERING);

        $this->withHeaders($this->museHeaders())
            ->patchJson("/api/v1/muse/jobs/{$job->id}/status", ['status' => 'Ready'])
            ->assertOk();
        // Same-status report: early return, no second push.
        $this->withHeaders($this->museHeaders())
            ->patchJson("/api/v1/muse/jobs/{$job->id}/status", ['status' => 'Ready'])
            ->assertOk();

        $this->assertCount(1, $this->fakeSender->calls);
        $this->assertSame(1, PushDelivery::count());
    }

    public function test_direct_double_dispatch_sends_once(): void
    {
        $user = $this->makeUser();
        $this->createSubscription($user);
        $job = $this->makeJob($user, ProcessingJob::STATE_COMPLETED);

        PushDispatcher::dispatchJobEvent($job, PushDispatcher::EVENT_JOB_READY);
        PushDispatcher::dispatchJobEvent($job, PushDispatcher::EVENT_JOB_READY);

        $this->assertCount(1, $this->fakeSender->calls);
        $this->assertSame(1, PushDelivery::count());
    }

    public function test_dead_endpoint_is_pruned_after_410(): void
    {
        $user = $this->makeUser();
        $subscription = $this->createSubscription($user);
        $this->fakeSender->next = ['success' => false, 'expired' => true, 'reason' => '410 Gone'];
        $job = $this->makeJob($user, ProcessingJob::STATE_QUEUED);

        $this->withHeaders($this->museHeaders())
            ->patchJson("/api/v1/muse/jobs/{$job->id}/status", ['status' => 'Processing'])
            ->assertOk();

        $this->assertNull(PushSubscription::find($subscription->id));
        $delivery = PushDelivery::first();
        $this->assertSame(1, $delivery->subscriptions_attempted);
        $this->assertSame(0, $delivery->subscriptions_succeeded);
    }

    public function test_sender_throwing_never_breaks_the_transition(): void
    {
        $user = $this->makeUser();
        $this->createSubscription($user);
        $this->fakeSender->throwOnSend = true;
        $job = $this->makeJob($user, ProcessingJob::STATE_RENDERING);

        $this->withHeaders($this->museHeaders())
            ->patchJson("/api/v1/muse/jobs/{$job->id}/status", ['status' => 'Ready'])
            ->assertOk();

        $this->assertSame(ProcessingJob::STATE_COMPLETED, $job->fresh()->state);
        $this->assertDatabaseHas('notifications', [
            'job_id' => $job->id,
            'type' => Notification::TYPE_JOB_READY,
        ]);
    }

    public function test_no_vapid_keys_means_silent_no_op(): void
    {
        config([
            'services.vapid.public_key' => null,
            'services.vapid.private_key' => null,
            'services.vapid.subject' => null,
        ]);
        $user = $this->makeUser();
        $this->createSubscription($user);
        $job = $this->makeJob($user, ProcessingJob::STATE_QUEUED);

        $this->withHeaders($this->museHeaders())
            ->patchJson("/api/v1/muse/jobs/{$job->id}/status", ['status' => 'Processing'])
            ->assertOk();

        $this->assertCount(0, $this->fakeSender->calls);
        $this->assertSame(0, PushDelivery::count());
        $this->assertSame(ProcessingJob::STATE_PROBING, $job->fresh()->state);
    }

    public function test_no_subscription_means_no_send_and_no_error(): void
    {
        $user = $this->makeUser();
        $job = $this->makeJob($user, ProcessingJob::STATE_QUEUED);

        $this->withHeaders($this->museHeaders())
            ->patchJson("/api/v1/muse/jobs/{$job->id}/status", ['status' => 'Processing'])
            ->assertOk();

        $this->assertCount(0, $this->fakeSender->calls);
        // The (job, event) row is still claimed, so a later subscribe
        // does not retro-send a stale "started" push.
        $this->assertSame(1, PushDelivery::count());
    }
}

/**
 * Test double for PushSender: records every send and returns a
 * canned outcome instead of touching a push service.
 */
class FakePushSender extends PushSender
{
    /** @var array<int, array{endpoint: string, payload: string}> */
    public array $calls = [];

    /** @var array{success: bool, expired: bool, reason: string|null} */
    public array $next = ['success' => true, 'expired' => false, 'reason' => null];

    public bool $throwOnSend = false;

    public function send(
        string $endpoint,
        string $p256dh,
        string $auth,
        string $payload,
        array $vapid,
    ): array {
        if ($this->throwOnSend) {
            throw new \RuntimeException('push service unreachable');
        }
        $this->calls[] = ['endpoint' => $endpoint, 'payload' => $payload];

        return $this->next;
    }
}
