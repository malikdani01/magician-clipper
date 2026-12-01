<?php

namespace App\Console\Commands;

use App\Support\ChannelWatchService;
use Illuminate\Console\Command;

/**
 * Batch 25 (2026-12-01): php artisan clipper:check-channel-watches.
 *
 * Checks every due channel watch (YouTube RSS / TikTok via tikwm)
 * and auto-creates a job for each newly detected video. The same
 * check runs over the muse API endpoint
 * (POST /api/v1/muse/channel-watches/check) for the bridge poll;
 * this command is the manual / server-cron way to run it. A run is
 * capped at 10 watches, and a watch whose interval has not passed
 * is skipped.
 */
class CheckChannelWatchesCommand extends Command
{
    protected $signature = 'clipper:check-channel-watches
        {--limit=10 : Maximum watches to check in this run}';

    protected $description = 'Check due channel watches and auto-create jobs for newly detected videos.';

    public function handle(): int
    {
        $summary = ChannelWatchService::checkDue((int) $this->option('limit'));

        $this->info("Checked {$summary['checked']} watch(es).");
        foreach ($summary['jobs_created'] as $created) {
            $this->line("  Watch {$created['watch_id']}: job {$created['job_id']} created for video {$created['video_id']}.");
        }
        foreach ($summary['errors'] as $error) {
            $this->warn("  Watch {$error['watch_id']}: {$error['error']}");
        }

        return self::SUCCESS;
    }
}
