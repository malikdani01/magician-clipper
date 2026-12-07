<?php

namespace App\Providers;

use App\Models\Clip;
use App\Models\Project;
use App\Policies\ClipPolicy;
use App\Policies\ProjectPolicy;
use Illuminate\Cache\RateLimiting\Limit;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\Facades\URL;
use Illuminate\Support\ServiceProvider;

class AppServiceProvider extends ServiceProvider
{
    /**
     * Register any application services.
     */
    public function register(): void
    {
        //
    }

    /**
     * Bootstrap any application services.
     */
    public function boot(): void
    {
        Gate::policy(Project::class, ProjectPolicy::class);
        Gate::policy(Clip::class, ClipPolicy::class);

        // Media assets and processing jobs are authorized through their
        // owning project (ProjectPolicy::view / ::update on $job->project).

        // Admins may do everything the policies gate; ownership checks in
        // the policies themselves already allow admins through.
        Gate::before(function ($user, $ability) {
            if ($user->isAdmin()) {
                return true;
            }

            return null;
        });

        // Named 1/min rate limiters for the two Muse bridge-poll
        // endpoints (2026-12-07 fix — see routes/api.php). Each
        // limiter gets its OWN bucket, keyed by caller IP.
        //
        // DO NOT collapse these back into a bare `throttle:1,1`:
        // Laravel keys the bare throttle bucket by domain + IP, NOT
        // by route, so two routes sharing `throttle:1,1` share ONE
        // token. The bridge poll calls channel-watches/check first
        // and check-due second, seconds apart, from the same egress
        // IP — the first call ate the only token and check-due ALWAYS
        // got 429 (565 attempts in the worker log, 563 x 429, zero
        // successes since f662482), so the due-post reminders and
        // plan-expiry sweep never ran in practice. A named limiter
        // prefixes its cache key with the limiter name, so the two
        // endpoints can never share a bucket again while each stays
        // at 1/min.
        RateLimiter::for('muse-channel-watch-check', function (Request $request) {
            return Limit::perMinute(1)->by($request->ip());
        });
        RateLimiter::for('muse-scheduled-posts-check-due', function (Request $request) {
            return Limit::perMinute(1)->by($request->ip());
        });

        // Generated URLs (clip download_url, etc.) must use the same
        // scheme as APP_URL. Render terminates TLS and forwards plain
        // HTTP to the container, so without this the URL generator
        // follows the incoming request and builds http:// URLs — the
        // browser blocks those as mixed content on the https://
        // frontend, the download fetch throws, and the UI reports
        // "Backend is not reachable" even though the backend is up
        // (seen live 2026-11-23). Local dev keeps http because its
        // APP_URL is http://127.0.0.1:8000.
        if (str_starts_with((string) config('app.url'), 'https://')) {
            URL::forceScheme('https');
        } else {
            // Explicit reset so a stale forced scheme can never linger
            // (e.g. in tests that re-boot the provider with an http URL).
            URL::forceScheme(null);
        }
    }
}
