<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Batch 25 (2026-12-01): headline override on a clip re-render.
 *
 * When the user picks one of a clip's hook variants, the re-render
 * row carries the chosen hook text verbatim (max 120 chars — the
 * same cap as ai_hook). The worker burns this text as the clip's
 * headline instead of deriving one. Null on every other re-render
 * (style-only, transcript-edit, A/B variant) — those render exactly
 * as before.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('clip_rerenders', function (Blueprint $table) {
            $table->string('headline_override', 120)->nullable();
        });
    }

    public function down(): void
    {
        Schema::table('clip_rerenders', function (Blueprint $table) {
            $table->dropColumn('headline_override');
        });
    }
};
