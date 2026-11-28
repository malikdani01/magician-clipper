<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Batch 18 — Workflow (2026-11-28): posting calendar / queue
 * (scheduling side ONLY — no auto-posting). Rows are USER-CREATED
 * ONLY: the user picks a Ready clip, a platform and a future date +
 * time, and the row sits in the queue until they post the clip
 * themselves and mark it Posted (or Cancel it). Nothing in this
 * table ever posts anything automatically, and no row is ever
 * created by the system — an empty queue is an honest empty state.
 *
 * One active schedule per clip per platform: the unique index on
 * (clip_id, platform, status) allows at most one 'scheduled' row
 * per clip + platform (a posted or cancelled row does not block a
 * new schedule). Deleting the clip deletes its rows (cascade).
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('scheduled_posts', function (Blueprint $table) {
            $table->id();
            $table->foreignId('user_id')->constrained('users')->cascadeOnDelete();
            $table->foreignId('clip_id')->constrained('clips')->cascadeOnDelete();
            $table->string('platform');
            $table->dateTime('scheduled_at');
            $table->string('status')->default('scheduled');
            $table->timestamps();
            $table->unique(['clip_id', 'platform', 'status']);
            $table->index(['user_id', 'scheduled_at']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('scheduled_posts');
    }
};
