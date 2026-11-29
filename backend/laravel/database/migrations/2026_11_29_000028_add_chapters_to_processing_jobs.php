<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Batch 21 (2026-11-29): auto chapters — the worker derives chapter
 * markers from the job's own transcript and reports them with the
 * final Ready status (see MuseJobController::updateStatus). Stored
 * as JSON: [{start, end, title}] in source seconds. Null on jobs
 * made before this batch and on silent jobs (no transcript to
 * derive chapters from).
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('processing_jobs', function (Blueprint $table) {
            $table->json('chapters')->nullable()->after('hashtags');
        });
    }

    public function down(): void
    {
        Schema::table('processing_jobs', function (Blueprint $table) {
            $table->dropColumn('chapters');
        });
    }
};
