<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * AI hook rewrite (List #2 item 8, own batch after Batch 18,
 * 2026-11-29): per-clip AI-written text from Gemini
 * (gemini-2.5-flash), stored by the worker alongside the clip.
 *
 * clips.ai_hook: the rewritten opening hook line, burned as the
 * clip's on-screen headline for its first seconds (the spoken
 * audio is unchanged). Null when the rewrite was off, skipped, or
 * the clip predates the batch.
 * clips.ai_description: the AI-written short description (1-2
 * sentences). The AI title goes in the existing title_suggestion
 * column (it IS the clip's title suggestion, AI-written); the AI
 * hashtags go in the existing hashtags column, but only when the
 * clip had no hashtags of its own.
 * clips.ai_model: the model that wrote it (e.g. gemini-2.5-flash).
 * clips.ai_original_opening: the clip's own first spoken line, so
 * the job page can show the original next to the rewrite.
 * clips.ai_fallback_reason: why the rewrite fell back to the
 * deterministic text (no key, API error, no opening speech,
 * campaign OST required). Null when the rewrite ran — and also
 * null when the feature was deliberately off (nothing to explain).
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('clips', function (Blueprint $table) {
            $table->string('ai_hook', 120)->nullable();
            $table->string('ai_description', 500)->nullable();
            $table->string('ai_model', 50)->nullable();
            $table->string('ai_original_opening', 255)->nullable();
            $table->string('ai_fallback_reason', 255)->nullable();
        });
    }

    public function down(): void
    {
        Schema::table('clips', function (Blueprint $table) {
            $table->dropColumn([
                'ai_hook',
                'ai_description',
                'ai_model',
                'ai_original_opening',
                'ai_fallback_reason',
            ]);
        });
    }
};
