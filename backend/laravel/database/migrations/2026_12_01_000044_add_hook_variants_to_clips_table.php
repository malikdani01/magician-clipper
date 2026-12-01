<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Batch 25 (2026-12-01): hook variants per clip.
 *
 * The worker writes up to 3 distinct hook texts per clip (the
 * clip's headline + two further real spoken-word alternatives) as
 * a JSON array. Null on clips rendered before this batch and on
 * campaign clips (the guard skips variants there) — never
 * invented, never back-filled.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('clips', function (Blueprint $table) {
            $table->json('hook_variants')->nullable();
        });
    }

    public function down(): void
    {
        Schema::table('clips', function (Blueprint $table) {
            $table->dropColumn('hook_variants');
        });
    }
};
