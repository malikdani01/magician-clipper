<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Batch 26 (2026-12-01): posting-queue fields on scheduled posts.
 *
 * connected_account_id — the account a scheduled post should go
 * out on (nullable: scheduling without an account is still
 * allowed; Post now then refuses honestly with
 * account_not_connected). Must belong to the user and match the
 * row's platform (enforced in ScheduledPostController).
 *
 * post_attempted_at / posted_at / post_error / post_reference —
 * the honest record of a Post-now attempt: when it was tried,
 * when it succeeded, the exact failure reason when it did not,
 * and the platform's publish/media id on success. A failed
 * attempt moves the row to status 'failed' (a new status — the
 * existing scheduled/posted/cancelled values are unchanged) and
 * the user can retry Post now from 'failed' or reschedule it.
 * Nothing is ever auto-posted: rows only change state through
 * the user's own actions (Post now / Mark posted / Cancel).
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('scheduled_posts', function (Blueprint $table) {
            $table->foreignId('connected_account_id')->nullable()
                ->after('clip_id')
                ->constrained('connected_accounts')->nullOnDelete();
            $table->dateTime('post_attempted_at')->nullable()->after('scheduled_at');
            $table->dateTime('posted_at')->nullable()->after('post_attempted_at');
            $table->text('post_error')->nullable()->after('posted_at');
            $table->string('post_reference')->nullable()->after('post_error');
        });
    }

    public function down(): void
    {
        Schema::table('scheduled_posts', function (Blueprint $table) {
            $table->dropForeign(['connected_account_id']);
            $table->dropColumn([
                'connected_account_id',
                'post_attempted_at',
                'posted_at',
                'post_error',
                'post_reference',
            ]);
        });
    }
};
