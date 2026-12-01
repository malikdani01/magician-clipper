<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Batch 25 (2026-12-01): channel-watch detections.
 *
 * One row per video a watch has already turned into a job (or
 * tried to). The unique (watch_id, video_id) pair is the hard
 * guard against ever creating two jobs for the same video — a
 * second check for the same video hits the unique key instead of
 * a second job. job_id is null when the row was written but the
 * job creation itself failed (never the case in practice: the row
 * is written in the same transaction as the job).
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('channel_watch_detections', function (Blueprint $table) {
            $table->id();
            $table->foreignId('channel_watch_id')->constrained('channel_watches')->cascadeOnDelete();
            $table->string('video_id', 200);
            $table->string('video_url', 1000);
            $table->string('video_title', 500)->nullable();
            $table->foreignId('job_id')->nullable()->constrained('processing_jobs')->nullOnDelete();
            $table->timestamps();
            $table->unique(['channel_watch_id', 'video_id']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('channel_watch_detections');
    }
};
