<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Batch 25 (2026-12-01): trending sounds cache.
 *
 * One row per TikTok sound seen trending, as returned by TikTok's
 * trending-music feed. The table is a CACHE, not a catalogue: rows
 * are only ever written by TrendingSoundService::refresh() from a
 * live fetch, and list() treats rows older than 6 hours as stale.
 * A row is never hand-written and never presented as live when it
 * is stale — a stale cache reads as "unavailable", never as a
 * fake trending list.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('trending_sounds', function (Blueprint $table) {
            $table->id();
            $table->string('music_id', 100)->nullable()->unique();
            $table->string('title', 500);
            $table->string('author', 500)->nullable();
            $table->string('play_url', 1000)->nullable();
            $table->string('cover_url', 1000)->nullable();
            $table->unsignedBigInteger('video_count')->nullable();
            $table->string('source', 50)->default('tiktok');
            $table->timestamp('fetched_at');
            $table->timestamps();
            $table->index('fetched_at');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('trending_sounds');
    }
};
