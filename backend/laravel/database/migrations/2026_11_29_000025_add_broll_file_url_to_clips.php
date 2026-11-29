<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Batch 19 (2026-11-29): the direct Pexels file URL of the stock
 * video overlaid on a clip.
 *
 * clips.b_roll_source_url is the human-facing Pexels page URL (shown
 * on the job page); b_roll_file_url is the direct video-file URL the
 * worker downloads — a re-render re-applies the SAME stock overlay
 * from this URL without needing the Pexels key again. It is worker-
 * only (never in the user-facing clip payload).
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('clips', function (Blueprint $table) {
            $table->string('b_roll_file_url', 500)->nullable();
        });
    }

    public function down(): void
    {
        Schema::table('clips', function (Blueprint $table) {
            $table->dropColumn('b_roll_file_url');
        });
    }
};
