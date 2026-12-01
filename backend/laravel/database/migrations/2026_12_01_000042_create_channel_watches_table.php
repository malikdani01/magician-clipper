<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Batch 25 (2026-12-01): channel watch.
 *
 * One row per channel/profile the user watches. The checker polls
 * the channel's public feed (YouTube RSS; TikTok via tikwm) and
 * auto-creates a job when a new video appears. job_settings is the
 * validated job-creation settings snapshot the auto-jobs are built
 * from (platform, aspect, clip count, duration, captions) — the
 * same rules as JobSettingsRules, validated at creation.
 * last_seen_video_id is only ever advanced AFTER a job was created
 * for that video, so a failed check never loses a video; the
 * detections table (unique per watch+video) is the second guard
 * against ever creating two jobs for one video.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('channel_watches', function (Blueprint $table) {
            $table->id();
            $table->foreignId('user_id')->constrained('users')->cascadeOnDelete();
            $table->foreignId('project_id')->constrained('projects')->cascadeOnDelete();
            $table->string('platform', 20);
            $table->string('channel_url', 1000);
            $table->string('channel_ref', 500);
            $table->string('channel_title', 500)->nullable();
            $table->json('job_settings');
            $table->unsignedInteger('check_interval_minutes')->default(60);
            $table->string('last_seen_video_id', 200)->nullable();
            $table->string('last_seen_video_title', 500)->nullable();
            $table->timestamp('last_checked_at')->nullable();
            $table->string('last_error', 1000)->nullable();
            $table->string('status', 20)->default('active');
            $table->timestamps();
            $table->index(['user_id', 'status']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('channel_watches');
    }
};
