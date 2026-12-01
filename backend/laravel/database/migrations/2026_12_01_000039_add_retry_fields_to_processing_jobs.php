<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Batch 24 (2026-12-01): auto-retry bookkeeping on jobs.
 *
 * - retry_count: how many times the worker auto-retried this job
 *   after a transient failure (max 1; a manual admin/user retry does
 *   not count here — it is a separate, deliberate action).
 * - retry_after_at: the job must not be claimed before this time —
 *   the delay between a transient failure and its one retry. NULL
 *   means "no delay pending".
 * - failure_history: every failure this job has had, kept forever
 *   (a retry clears the CURRENT error_code/error_message, but the
 *   history survives — the original error is never lost).
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('processing_jobs', function (Blueprint $table) {
            $table->unsignedInteger('retry_count')->default(0)->after('error_message');
            $table->timestamp('retry_after_at')->nullable()->after('retry_count');
            $table->json('failure_history')->nullable()->after('retry_after_at');
        });
    }

    public function down(): void
    {
        Schema::table('processing_jobs', function (Blueprint $table) {
            $table->dropColumn(['retry_count', 'retry_after_at', 'failure_history']);
        });
    }
};
