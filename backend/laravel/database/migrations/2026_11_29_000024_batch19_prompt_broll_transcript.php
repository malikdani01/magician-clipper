<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Batch 19 (2026-11-29): prompt moment search, B-roll, transcript
 * editor (+ the StockFootageSetting table for the Pexels key).
 *
 * processing_jobs.transcript_segments: the Whisper transcript the
 * worker uploads after transcription (JSON array of segments with
 * start/end/text/words, capped at 5000 segments). Null on jobs made
 * before this batch and on silent jobs — the editor shows an honest
 * empty state for those instead of fake text.
 *
 * clips.b_roll_applied: the worker actually overlaid stock footage
 * on this clip. b_roll_segments: the clip-relative [start, end]
 * spans that were overlaid (JSON). b_roll_source_url: the Pexels
 * page URL of the stock video used (null when none was applied).
 *
 * clip_rerenders.transcript_cuts: the [start, end] source-time spans
 * the user deleted in the transcript editor (JSON), re-applied by
 * the worker on the re-render. Null on style-only re-renders.
 *
 * stock_footage_settings: one row per user — their own free Pexels
 * API key (stored ENCRYPTED, never returned by the API) + whether
 * B-roll is enabled for their account. The key is the user's own;
 * it is never in chat, never logged, never hardcoded anywhere.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('processing_jobs', function (Blueprint $table) {
            $table->json('transcript_segments')->nullable();
        });

        Schema::table('clips', function (Blueprint $table) {
            $table->boolean('b_roll_applied')->default(false);
            $table->json('b_roll_segments')->nullable();
            $table->string('b_roll_source_url', 500)->nullable();
        });

        Schema::table('clip_rerenders', function (Blueprint $table) {
            $table->json('transcript_cuts')->nullable();
        });

        Schema::create('stock_footage_settings', function (Blueprint $table) {
            $table->id();
            $table->foreignId('user_id')->constrained()->cascadeOnDelete();
            $table->text('api_key')->nullable();
            $table->boolean('enabled')->default(false);
            $table->timestamps();
            $table->unique('user_id');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('stock_footage_settings');

        Schema::table('clip_rerenders', function (Blueprint $table) {
            $table->dropColumn('transcript_cuts');
        });

        Schema::table('clips', function (Blueprint $table) {
            $table->dropColumn(['b_roll_applied', 'b_roll_segments', 'b_roll_source_url']);
        });

        Schema::table('processing_jobs', function (Blueprint $table) {
            $table->dropColumn('transcript_segments');
        });
    }
};
