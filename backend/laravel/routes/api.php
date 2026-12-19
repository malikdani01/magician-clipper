<?php

use App\Http\Controllers\Api\V1\AdminController;
use App\Http\Controllers\Api\V1\ApiKeyController;
use App\Http\Controllers\Api\V1\AuthController;
use App\Http\Controllers\Api\V1\AvatarController;
use App\Http\Controllers\Api\V1\AvatarProviderSettingController;
use App\Http\Controllers\Api\V1\BestTimeController;
use App\Http\Controllers\Api\V1\BrandAssetController;
use App\Http\Controllers\Api\V1\CampaignBriefController;
use App\Http\Controllers\Api\V1\CapabilitiesController;
use App\Http\Controllers\Api\V1\ClipController;
use App\Http\Controllers\Api\V1\ClipShareController;
use App\Http\Controllers\Api\V1\ConnectedAccountController;
use App\Http\Controllers\Api\V1\ChannelWatchController;
use App\Http\Controllers\Api\V1\CloudStorageController;
use App\Http\Controllers\Api\V1\EdlController;
use App\Http\Controllers\Api\V1\ExportController;
use App\Http\Controllers\Api\V1\GoogleAuthController;
use App\Http\Controllers\Api\V1\InsightsController;
use App\Http\Controllers\Api\V1\JobController;
use App\Http\Controllers\Api\V1\JobPresetController;
use App\Http\Controllers\Api\V1\MediaController;
use App\Http\Controllers\Api\V1\MediaLibraryController;
use App\Http\Controllers\Api\V1\MuseJobController;
use App\Http\Controllers\Api\V1\NotificationController;
use App\Http\Controllers\Api\V1\PlanController;
use App\Http\Controllers\Api\V1\PlatformSettingsController;
use App\Http\Controllers\Api\V1\ProjectController;
use App\Http\Controllers\Api\V1\PublicApiController;
use App\Http\Controllers\Api\V1\PushSubscriptionController;
use App\Http\Controllers\Api\V1\ScheduledPostController;
use App\Http\Controllers\Api\V1\SettingsController;
use App\Http\Controllers\Api\V1\ClonedVoiceController;
use App\Http\Controllers\Api\V1\StockFootageController;
use App\Http\Controllers\Api\V1\TrendingSoundController;
use App\Http\Controllers\Api\V1\VoiceCloneSettingController;
use App\Http\Controllers\Api\V1\WebhookController;
use App\Http\Controllers\Api\V1\WorkspaceController;
use Illuminate\Support\Facades\Route;

/*
|--------------------------------------------------------------------------
| API Routes — Magician Clipper, versioned /api/v1 (spec §11)
|--------------------------------------------------------------------------
| Public: auth register/login. Everything else requires a Sanctum token
| (auth:sanctum). Admin routes additionally require the 'admin'
| middleware (EnsureAdmin) — normal users get 403.
| Rate limits: auth endpoints are throttled (spec §13); uploads and
| expensive job endpoints get tighter limits in Phase 3.
*/

Route::prefix('v1')->group(function () {

    // --- Public health check (CORS-covered; the frontend's availability
    // probe uses this, not /up, which has no CORS headers) ---
    Route::get('/health', function () {
        return response()->json(['status' => 'ok', 'service' => 'magician-clipper-api']);
    });

    // --- Batch 24: public share-link serve (no login). Unknown or
    // tampered tokens answer 404, expired/revoked answer 410 — never
    // a login redirect. Throttled: a public file endpoint must not
    // be a free download hose. ---
    Route::get('/s/{token}', [ClipShareController::class, 'serve'])
        ->middleware('throttle:60,1');

    // --- Authentication (public, throttled) ---
    Route::post('/auth/register', [AuthController::class, 'register'])
        ->middleware('throttle:10,1');
    Route::post('/auth/login', [AuthController::class, 'login'])
        ->middleware('throttle:10,1');
    // Batch 11: Google sign-in (public). The redirect endpoint
    // returns { redirect_url } or 422 google_not_configured when
    // the keys are not set yet; the callback is where Google
    // returns the user (it redirects on to the frontend).
    Route::get('/auth/google/redirect', [GoogleAuthController::class, 'redirect'])
        ->middleware('throttle:10,1');
    Route::get('/auth/google/callback', [GoogleAuthController::class, 'callback'])
        ->middleware('throttle:10,1');
    // Batch 26: Connected Accounts — the OAuth callback is public
    // (the platform calls it; the state token carries the user).
    // It redirects on to the frontend /accounts page.
    Route::get('/connected-accounts/{platform}/callback', [ConnectedAccountController::class, 'callback'])
        ->middleware('throttle:10,1');

    Route::middleware('auth:sanctum')->group(function () {

        Route::post('/auth/logout', [AuthController::class, 'logout']);
        Route::get('/me', [AuthController::class, 'me']);
        Route::get('/me/stats', [AuthController::class, 'stats']);

        // Batch 11: plans — the active plans, my current plan +
        // usage, and my plan requests.
        Route::get('/plans', [PlanController::class, 'index']);
        Route::get('/me/plan', [PlanController::class, 'myPlan']);
        Route::get('/plan-requests', [PlanController::class, 'myRequests']);
        Route::post('/plan-requests', [PlanController::class, 'requestPlan'])
            ->middleware('throttle:6,1');

        // Batch 10: the platform view — limits, feature toggles, page
        // visibility, maintenance mode, announcement + this user's
        // daily usage. The user panel reads this once per session.
        Route::get('/platform', [PlatformSettingsController::class, 'publicView']);

        // --- Projects ---
        Route::get('/projects', [ProjectController::class, 'index']);
        Route::post('/projects', [ProjectController::class, 'store']);
        Route::get('/projects/{project}', [ProjectController::class, 'show']);
        Route::patch('/projects/{project}', [ProjectController::class, 'update']);
        Route::delete('/projects/{project}', [ProjectController::class, 'destroy']);

        // --- Workspaces (Batch 23: team workspaces) ---
        Route::get('/workspaces', [WorkspaceController::class, 'index']);
        Route::post('/workspaces', [WorkspaceController::class, 'store']);
        Route::get('/workspaces/{workspace}', [WorkspaceController::class, 'show']);
        Route::patch('/workspaces/{workspace}', [WorkspaceController::class, 'update']);
        Route::delete('/workspaces/{workspace}', [WorkspaceController::class, 'destroy']);
        Route::get('/workspaces/{workspace}/members', [WorkspaceController::class, 'members']);
        Route::post('/workspaces/{workspace}/members', [WorkspaceController::class, 'invite'])
            ->middleware('throttle:10,1');
        Route::patch('/workspaces/{workspace}/members/{user}', [WorkspaceController::class, 'updateMember']);
        Route::delete('/workspaces/{workspace}/members/{user}', [WorkspaceController::class, 'removeMember']);
        Route::post('/invitations/{token}/accept', [WorkspaceController::class, 'acceptInvitation'])
            ->middleware('throttle:10,1');

        // --- Media (upload + listing) ---
        Route::post('/projects/{project}/upload', [MediaController::class, 'upload'])
            ->middleware('throttle:6,1');
        Route::get('/projects/{project}/media', [MediaController::class, 'index']);

        // --- Analysis (starts a processing job) ---
        Route::post('/projects/{project}/analyze', [ProjectController::class, 'analyze'])
            ->middleware('throttle:6,1');

        // --- Processing jobs (user-facing, Phase 3 Job System) ---
        Route::get('/jobs', [JobController::class, 'index']);
        Route::post('/jobs', [JobController::class, 'store'])
            ->middleware('throttle:6,1');
        // Batch 26: bulk LINK jobs — several links, one job each
        // (max 5). Registered before /jobs/{job} so the literal
        // segment can never be captured as a job id.
        Route::post('/jobs/bulk-links', [JobController::class, 'storeBulkLinks'])
            ->middleware('throttle:6,1');
        Route::get('/jobs/{job}', [JobController::class, 'show']);
        Route::post('/jobs/{job}/cancel', [JobController::class, 'cancel']);
        Route::post('/jobs/{job}/retry', [JobController::class, 'retry']);
        // Batch 19: the worker-uploaded transcript for the editor.
        Route::get('/jobs/{job}/transcript', [JobController::class, 'transcript']);
        // Batch 12: tick the manual campaign brief checks.
        Route::patch('/jobs/{job}/campaign-checks', [JobController::class, 'updateCampaignChecks']);

        // Campaign brief file attach (2026-12-02): extract the text of
        // an attached .pdf / .docx / .txt brief into the wizard
        // textarea. The file itself is never stored — only its text
        // is returned.
        Route::post('/campaign-brief/extract', [CampaignBriefController::class, 'extract'])
            ->middleware('throttle:10,1');

        // --- Job presets (saved job settings) ---
        Route::get('/presets', [JobPresetController::class, 'index']);
        Route::post('/presets', [JobPresetController::class, 'store']);
        // Batch 21: the Templates library edit (rename + settings).
        Route::get('/presets/{preset}', [JobPresetController::class, 'show']);
        Route::patch('/presets/{preset}', [JobPresetController::class, 'update']);
        Route::delete('/presets/{preset}', [JobPresetController::class, 'destroy']);

        // --- Stock Library (Batch 21) ---
        // Stock clips (Pexels, needs the saved key) + music
        // (Openverse, keyless) + my saved tracks.
        Route::get('/library/stock', [MediaLibraryController::class, 'stock']);
        Route::get('/library/music', [MediaLibraryController::class, 'music']);
        Route::get('/library/music/saved', [MediaLibraryController::class, 'myMusic']);
        Route::post('/library/music/saved', [MediaLibraryController::class, 'storeMusic']);
        Route::get('/library/music/saved/{track}', [MediaLibraryController::class, 'showMusic']);
        Route::delete('/library/music/saved/{track}', [MediaLibraryController::class, 'destroyMusic']);

        // --- Notifications ---
        Route::get('/notifications', [NotificationController::class, 'index']);
        Route::patch('/notifications/{notification}/read', [NotificationController::class, 'markRead']);
        Route::post('/notifications/read-all', [NotificationController::class, 'markAllRead']);

        // --- Web Push notifications (2026-12-02) ---
        // The browser subscribes from the service worker with the
        // VAPID public key; the server pushes to those endpoints
        // when the user's jobs change state. Subscribe is throttled
        // — a subscription is a long-lived row, not a frequent call.
        Route::get('/push/vapid-public-key', [PushSubscriptionController::class, 'publicKey']);
        Route::get('/push/subscriptions', [PushSubscriptionController::class, 'index']);
        Route::post('/push/subscriptions', [PushSubscriptionController::class, 'store'])
            ->middleware('throttle:30,1');
        Route::post('/push/subscriptions/unsubscribe', [PushSubscriptionController::class, 'unsubscribe'])
            ->middleware('throttle:30,1');
        Route::delete('/push/subscriptions/{subscription}', [PushSubscriptionController::class, 'destroy']);

        // --- Clips ---
        // POST /clips/zip is registered before /clips/{clip} so the
        // literal 'zip' can never be captured as a clip id.
        Route::post('/clips/zip', [ClipController::class, 'zip']);
        Route::get('/projects/{project}/clips', [ClipController::class, 'index']);
        Route::get('/clips/{clip}', [ClipController::class, 'show']);
        Route::get('/clips/{clip}/download', [ClipController::class, 'download']);
        Route::get('/clips/{clip}/audio', [ClipController::class, 'audio']);
        // Batch 24: shareable clip links (signed, expiring, revocable).
        // The full URL is returned only at creation.
        Route::post('/clips/{clip}/share-links', [ClipShareController::class, 'store']);
        Route::get('/clips/{clip}/share-links', [ClipShareController::class, 'index']);
        Route::delete('/clips/{clip}/share-links/{link}', [ClipShareController::class, 'destroy']);
        Route::get('/clips/{clip}/thumbnail', [ClipController::class, 'thumbnail']);
        Route::patch('/clips/{clip}', [ClipController::class, 'update']);
        Route::post('/clips/{clip}/render', [ClipController::class, 'render'])
            ->middleware('throttle:6,1');
        // Batch 25: pick one of a clip's hook variants and re-render
        // with that hook (the caption style stays the clip's own).
        Route::post('/clips/{clip}/use-hook', [ClipController::class, 'useHook'])
            ->middleware('throttle:6,1');
        // Batch 9: bulk re-render (before /clips/{clip} captures) +
        // A/B variants of one clip.
        Route::post('/clips/bulk-rerender', [ClipController::class, 'bulkRerender'])
            ->middleware('throttle:6,1');
        Route::post('/clips/{clip}/variants', [ClipController::class, 'createVariant'])
            ->middleware('throttle:6,1');
        Route::get('/clips/{clip}/rerenders', [ClipController::class, 'rerenders']);
        // Batch 19: text-based editing — delete words/phrases and
        // the clip re-renders without them.
        Route::post('/clips/{clip}/transcript-edit', [ClipController::class, 'transcriptEdit'])
            ->middleware('throttle:6,1');
        // Batch 4: favourite toggle, thumbnail picker, candidate frames.
        Route::patch('/clips/{clip}/favourite', [ClipController::class, 'toggleFavourite']);
        Route::patch('/clips/{clip}/thumbnail', [ClipController::class, 'setThumbnail']);
        Route::get('/clips/{clip}/candidates/{index}', [ClipController::class, 'candidate']);
        // Batch 15: user-entered posted results for one clip.
        Route::post('/clips/{clip}/performance', [ClipController::class, 'storePerformance']);

        // Batch 18: posting calendar / queue — scheduling side ONLY,
        // no auto-posting. The user schedules a Ready clip, posts it
        // themselves, then marks it Posted (or Cancels it).
        Route::get('/scheduled-posts', [ScheduledPostController::class, 'index']);
        Route::post('/scheduled-posts', [ScheduledPostController::class, 'store']);
        Route::patch('/scheduled-posts/{scheduledPost}', [ScheduledPostController::class, 'update']);
        // Batch 26: Post now — the user's explicit post attempt for
        // one row, gated behind its connected account.
        Route::post('/scheduled-posts/{scheduledPost}/post-now', [ScheduledPostController::class, 'postNow'])
            ->middleware('throttle:6,1');

        // Batch 26: Connected Accounts — TikTok / Instagram via
        // OAuth. Honest "not configured" until the user's own
        // developer-app credentials are saved (see
        // ConnectedAccountController).
        Route::get('/connected-accounts', [ConnectedAccountController::class, 'index']);
        Route::get('/connected-accounts/{platform}/app-settings', [ConnectedAccountController::class, 'showAppSettings']);
        Route::put('/connected-accounts/{platform}/app-settings', [ConnectedAccountController::class, 'saveAppSettings']);
        Route::get('/connected-accounts/{platform}/connect', [ConnectedAccountController::class, 'connect'])
            ->middleware('throttle:10,1');
        Route::delete('/connected-accounts/{platform}', [ConnectedAccountController::class, 'disconnect']);

        // Batch 25: best time to post — general per-platform windows
        // (labelled general) + the honest personalised flag.
        Route::get('/best-time-to-post', [BestTimeController::class, 'index']);
        // Batch 25: TikTok trending sounds — the live list when the
        // feed answers, available:false with the reason when it does
        // not; a cached sound saves as a Stock Library track.
        Route::get('/trending-sounds', [TrendingSoundController::class, 'index']);
        Route::post('/trending-sounds/{sound}/save', [TrendingSoundController::class, 'save']);
        // Batch 25: channel watch — poll a channel's public feed and
        // auto-create a job when a new video appears.
        Route::get('/channel-watches', [ChannelWatchController::class, 'index']);
        Route::post('/channel-watches', [ChannelWatchController::class, 'store']);
        Route::get('/channel-watches/{watch}', [ChannelWatchController::class, 'show']);
        Route::patch('/channel-watches/{watch}', [ChannelWatchController::class, 'update']);
        Route::delete('/channel-watches/{watch}', [ChannelWatchController::class, 'destroy']);
        Route::post('/channel-watches/{watch}/check', [ChannelWatchController::class, 'check']);

        // Batch 4: "What works best" — real aggregation of the user's
        // own Ready jobs (never fabricated; <3 jobs → omitted).
        Route::get('/insights/settings', [InsightsController::class, 'settings']);
        // Batch 15: "Real results" — real aggregation of the user's
        // own posted results (never fabricated; <3 clips → omitted).
        Route::get('/insights/performance', [InsightsController::class, 'performance']);

        // --- Exports ---
        Route::post('/projects/{project}/export', [ExportController::class, 'store'])
            ->middleware('throttle:6,1');
        Route::get('/exports', [ExportController::class, 'index']);
        Route::get('/exports/{export}', [ExportController::class, 'show']);
        Route::get('/exports/{export}/download', [ExportController::class, 'download']);

        // --- Brand kit (intro/outro/logo assets) ---
        Route::get('/brand-kit/assets', [BrandAssetController::class, 'index']);
        Route::post('/brand-kit/assets', [BrandAssetController::class, 'store'])
            ->middleware('throttle:6,1');
        Route::get('/brand-kit/assets/{asset}/download', [BrandAssetController::class, 'download']);
        Route::delete('/brand-kit/assets/{asset}', [BrandAssetController::class, 'destroy']);

        // --- Settings ---
        Route::get('/settings', [SettingsController::class, 'show']);
        Route::patch('/settings', [SettingsController::class, 'update']);

        // --- Cloud storage (Batch 5: S3-compatible bucket settings) ---
        Route::get('/cloud-storage', [CloudStorageController::class, 'show']);
        Route::patch('/cloud-storage', [CloudStorageController::class, 'update']);
        Route::post('/cloud-storage/test', [CloudStorageController::class, 'test'])
            ->middleware('throttle:6,1');

        // --- Stock footage (Batch 19: free Pexels API key for B-roll) ---
        Route::get('/stock-footage', [StockFootageController::class, 'show']);
        Route::patch('/stock-footage', [StockFootageController::class, 'update']);
        Route::post('/stock-footage/test', [StockFootageController::class, 'test'])
            ->middleware('throttle:6,1');

        // --- Voices (Batch 22: cloned voices + Gemini TTS list) ---
        // tts-options is registered before /voices/{voice} so the
        // literal 'tts-options' can never be captured as a voice id.
        Route::get('/voices/tts-options', [ClonedVoiceController::class, 'ttsOptions']);
        // Round 4: Gemini text-to-speech for the Studio Editor.
        Route::post('/voices/tts', [ClonedVoiceController::class, 'tts'])
            ->middleware('throttle:10,1');
        Route::get('/voices', [ClonedVoiceController::class, 'index']);
        Route::post('/voices', [ClonedVoiceController::class, 'store'])
            ->middleware('throttle:6,1');
        Route::get('/voices/{voice}/sample', [ClonedVoiceController::class, 'sample']);
        Route::delete('/voices/{voice}', [ClonedVoiceController::class, 'destroy']);

        // --- Voice clone settings (Batch 22: provider key, mirrors
        // the stock-footage settings pattern exactly) ---
        Route::get('/settings/voice-clone', [VoiceCloneSettingController::class, 'show']);
        Route::patch('/settings/voice-clone', [VoiceCloneSettingController::class, 'update']);
        Route::post('/settings/voice-clone/test', [VoiceCloneSettingController::class, 'test'])
            ->middleware('throttle:6,1');

        // --- Avatars (Batch 23: AI avatars / digital twins) ---
        // options is registered before /avatars/{avatar} so the
        // literal 'options' can never be captured as an avatar id.
        Route::get('/avatars/options', [AvatarController::class, 'options']);
        Route::get('/avatars', [AvatarController::class, 'index']);
        Route::post('/avatars', [AvatarController::class, 'store'])
            ->middleware('throttle:6,1');
        Route::delete('/avatars/{avatar}', [AvatarController::class, 'destroy']);

        // --- Avatar provider settings (Batch 23: provider key,
        // mirrors the voice-clone settings pattern exactly) ---
        Route::get('/settings/avatar-provider', [AvatarProviderSettingController::class, 'show']);
        Route::patch('/settings/avatar-provider', [AvatarProviderSettingController::class, 'update']);
        Route::post('/settings/avatar-provider/test', [AvatarProviderSettingController::class, 'test'])
            ->middleware('throttle:6,1');

        // --- Server capabilities (Batch 23: honest flags the web
        // UI reads before offering 4K / AI upscaling / eye-contact
        // correction / avatars) ---
        Route::get('/capabilities', [CapabilitiesController::class, 'show']);

        // --- API keys (Batch 20: scoped Sanctum keys for the public
        // API). The plaintext is returned exactly once, at creation.
        Route::get('/api-keys', [ApiKeyController::class, 'index']);
        Route::post('/api-keys', [ApiKeyController::class, 'store'])
            ->middleware('throttle:10,1');
        Route::delete('/api-keys/{id}', [ApiKeyController::class, 'destroy']);

        // --- Webhooks (Batch 20: signed event deliveries + log) ---
        Route::get('/webhooks', [WebhookController::class, 'index']);
        Route::post('/webhooks', [WebhookController::class, 'store'])
            ->middleware('throttle:10,1');
        Route::patch('/webhooks/{id}', [WebhookController::class, 'update']);
        Route::delete('/webhooks/{id}', [WebhookController::class, 'destroy']);
        Route::get('/webhooks/{id}/deliveries', [WebhookController::class, 'deliveries']);

        // --- EDL export (Batch 20: CMX 3600 / FCP XML timelines) ---
        Route::get('/jobs/{job}/edl', [EdlController::class, 'export']);

        // --- Admin (role-gated) ---
        Route::prefix('admin')->middleware('admin')->group(function () {
            Route::get('/dashboard', [AdminController::class, 'dashboard']);
            Route::get('/users', [AdminController::class, 'users']);
            // Batch 10: user management — detail, role, suspend /
            // activate, delete, password reset, per-user overrides.
            Route::get('/users/{user}', [AdminController::class, 'showUser']);
            Route::patch('/users/{user}/role', [AdminController::class, 'updateUserRole']);
            Route::post('/users/{user}/suspend', [AdminController::class, 'suspendUser']);
            Route::post('/users/{user}/activate', [AdminController::class, 'activateUser']);
            Route::delete('/users/{user}', [AdminController::class, 'deleteUser']);
            Route::post('/users/{user}/reset-password', [AdminController::class, 'resetUserPassword']);
            Route::patch('/users/{user}/overrides', [AdminController::class, 'updateUserOverrides']);
            // Batch 11: plans — CRUD, requests (approve/decline),
            // assign to a user, revoke early. Manual activation
            // only; there is no payment gateway.
            Route::get('/plans', [AdminController::class, 'plans']);
            Route::post('/plans', [AdminController::class, 'storePlan']);
            Route::patch('/plans/{plan}', [AdminController::class, 'updatePlan']);
            Route::delete('/plans/{plan}', [AdminController::class, 'deletePlan']);
            Route::get('/plan-requests', [AdminController::class, 'planRequests']);
            Route::post('/plan-requests/{planRequest}/approve', [AdminController::class, 'approvePlanRequest']);
            Route::post('/plan-requests/{planRequest}/decline', [AdminController::class, 'declinePlanRequest']);
            Route::post('/users/{user}/plans', [AdminController::class, 'assignPlan']);
            Route::post('/user-plans/{userPlan}/revoke', [AdminController::class, 'revokeUserPlan']);
            Route::get('/projects', [AdminController::class, 'projects']);
            Route::delete('/projects/{project}', [AdminController::class, 'deleteProject']);
            Route::get('/jobs', [AdminController::class, 'jobs']);
            Route::get('/jobs/failed', [AdminController::class, 'failedJobs']);
            Route::delete('/jobs/{job}', [AdminController::class, 'deleteJob']);
            Route::get('/clips', [AdminController::class, 'clips']);
            Route::delete('/clips/{clip}', [AdminController::class, 'deleteClip']);
            // Batch 24: an admin may revoke any clip's share link.
            Route::delete('/clips/{clip}/share-links/{link}', [ClipShareController::class, 'destroy']);
            Route::post('/jobs/{job}/retry', [AdminController::class, 'retryJob']);
            Route::post('/jobs/{job}/cancel', [AdminController::class, 'cancelJob']);
            // Batch 10: platform controls (limits, feature + page
            // toggles, maintenance mode, announcement).
            Route::get('/platform-settings', [PlatformSettingsController::class, 'show']);
            Route::patch('/platform-settings', [PlatformSettingsController::class, 'update']);
            // Batch 10: activity log, reports, monitor, broadcast.
            Route::get('/activity-log', [AdminController::class, 'activityLog']);
            Route::get('/reports', [AdminController::class, 'reports']);
            Route::get('/monitor', [AdminController::class, 'monitor']);
            Route::post('/notifications/broadcast', [AdminController::class, 'broadcast'])
                ->middleware('throttle:5,1');
            // Batch 9: the admin changes their own email + password
            // in Admin Panel → Settings. Throttled: it verifies a
            // password, so brute-forcing it must be expensive.
            Route::patch('/settings/credentials', [AdminController::class, 'updateCredentials'])
                ->middleware('throttle:5,1');
            // Batch 9: database backup & restore (deploy-safety).
            // Create/restore are throttled: a dump/restore is real
            // server work. Restore upload added 2026-12-20 for the
            // Neon migration (Render free has no shell); it takes a
            // fresh safety backup first, same as artisan db:restore.
            Route::get('/backup', [AdminController::class, 'backupInfo']);
            Route::post('/backup', [AdminController::class, 'createBackup'])
                ->middleware('throttle:5,1');
            Route::get('/backup/download', [AdminController::class, 'downloadBackup']);
            Route::post('/backup/restore', [AdminController::class, 'restoreBackup'])
                ->middleware('throttle:5,1');
            Route::get('/system/health', [AdminController::class, 'health']);
            Route::get('/system/logs', [AdminController::class, 'logs']);
        });
    });

    // --- Public API (Batch 20) ---
    // Scoped API keys ONLY (public.api middleware): a session/login
    // token gets 401 here. Same curated shapes as the user panel,
    // scoped to the key's owner. Rate limit 60/min; job creation
    // keeps the panel's 6/min (same validation + limits apply).
    Route::prefix('public')->middleware('auth:sanctum')->group(function () {
        Route::get('/projects', [PublicApiController::class, 'indexProjects'])
            ->middleware(['public.api:projects:read', 'throttle:60,1']);
        Route::get('/projects/{project}', [PublicApiController::class, 'showProject'])
            ->middleware(['public.api:projects:read', 'throttle:60,1']);
        Route::get('/jobs', [PublicApiController::class, 'indexJobs'])
            ->middleware(['public.api:jobs:read', 'throttle:60,1']);
        Route::get('/jobs/{job}', [PublicApiController::class, 'showJob'])
            ->middleware(['public.api:jobs:read', 'throttle:60,1']);
        Route::post('/jobs', [PublicApiController::class, 'storeJob'])
            ->middleware(['public.api:jobs:create', 'throttle:6,1']);
        Route::get('/jobs/{job}/edl', [EdlController::class, 'export'])
            ->middleware(['public.api:jobs:read', 'throttle:60,1']);
        Route::get('/clips/{clip}', [PublicApiController::class, 'showClip'])
            ->middleware(['public.api:clips:read', 'throttle:60,1']);
    });

    // --- Muse-connected Job API (Phase 3) ---
    // Authenticated ONLY by the X-Muse-Api-Key header (muse.api
    // middleware), never by a user session. This is the channel the
    // worker uses to pick up Queued jobs, read their full settings and
    // source, report status, and upload rendered clips back.
    Route::prefix('muse')->middleware('muse.api')->group(function () {
        Route::get('/jobs', [MuseJobController::class, 'index']);
        Route::get('/jobs/{job}', [MuseJobController::class, 'show']);
        Route::get('/jobs/{job}/source', [MuseJobController::class, 'source']);
        // Batch 9: the worker downloads the job's music bed here
        // (404 when no bed was uploaded).
        Route::get('/jobs/{job}/music-bed', [MuseJobController::class, 'musicBed']);
        // Batch 19: the worker fetches the job owner's Pexels key
        // here (only when the job has B-roll on) and uploads the
        // Whisper transcript here after transcription.
        Route::get('/jobs/{job}/stock-key', [MuseJobController::class, 'stockKey']);
        // Batch 22: the worker fetches the job owner's voice-clone
        // key here (only when the job has a voice clone / overdub).
        Route::get('/jobs/{job}/voice-clone-key', [MuseJobController::class, 'voiceCloneKey']);
        // Batch 23: the worker fetches the job's avatar + the
        // owner's avatar-provider key here (only when the job has
        // an avatar_id set).
        Route::get('/jobs/{job}/avatar', [MuseJobController::class, 'avatar']);
        Route::post('/jobs/{job}/transcript', [MuseJobController::class, 'uploadTranscript']);
        Route::get('/brand-assets/{asset}/download', [MuseJobController::class, 'downloadBrandAsset']);
        Route::patch('/jobs/{job}/status', [MuseJobController::class, 'updateStatus']);
        // Batch 24: the worker's one auto-retry after a transient
        // failure, and the worker's runtime knobs (concurrency,
        // retry delay, share-link default expiry).
        Route::post('/jobs/{job}/auto-retry', [MuseJobController::class, 'autoRetry']);
        Route::get('/worker-config', [MuseJobController::class, 'workerConfig']);
        Route::post('/jobs/{job}/clips', [MuseJobController::class, 'storeClip'])
            ->middleware('throttle:30,1');
        Route::delete('/jobs/{job}/clips', [MuseJobController::class, 'destroyClips']);
        Route::get('/rerenders', [MuseJobController::class, 'listRerenders']);
        Route::patch('/rerenders/{rerender}/status', [MuseJobController::class, 'updateRerenderStatus']);
        // Batch 25: the bridge poll checks due channel watches here
        // (one call a minute; a run checks at most 10 watches).
        // Named 1/min limiter (AppServiceProvider::boot) — NOT a
        // bare `throttle:1,1`: Laravel keys the bare throttle by
        // domain + IP, not by route, so the bare form shared ONE
        // token with check-due below and check-due ALWAYS got 429
        // (2026-12-07 fix).
        Route::post('/channel-watches/check', [MuseJobController::class, 'checkChannelWatches'])
            ->middleware('throttle:muse-channel-watch-check');
        // Full notification coverage (2026-12-06): the bridge poll
        // checks due scheduled posts + expired plans here, right
        // next to the channel-watch check — same auth, same 1/min
        // rate, but its OWN named limiter bucket (see above).
        Route::post('/scheduled-posts/check-due', [MuseJobController::class, 'checkScheduledPostsDue'])
            ->middleware('throttle:muse-scheduled-posts-check-due');
        Route::post('/clips/{clip}/file', [MuseJobController::class, 'replaceClipFile'])
            ->middleware('throttle:30,1');
        // Batch 9: an A/B variant render uploads as a NEW clip row
        // (Variant B) instead of replacing the original in place.
        Route::post('/clips/{clip}/variant-file', [MuseJobController::class, 'uploadVariantClip'])
            ->middleware('throttle:30,1');
    });
});
