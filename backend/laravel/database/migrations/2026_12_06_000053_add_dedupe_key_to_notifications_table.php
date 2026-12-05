<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * Full notification coverage (2026-12-06): the dedupe key for
     * generic (non-job) notifications — one row per (user, event
     * occurrence), so a retried channel-watch check, a repeated
     * due-post sweep or a re-reported re-render can never notify
     * twice. Null on the older job rows (they dedupe on the unique
     * (job_id, type) index instead); the unique index allows many
     * NULLs, so those rows are unaffected.
     */
    public function up(): void
    {
        Schema::table('notifications', function (Blueprint $table) {
            $table->string('dedupe_key')->nullable()->after('type');
            $table->unique('dedupe_key');
        });
    }

    public function down(): void
    {
        Schema::table('notifications', function (Blueprint $table) {
            $table->dropUnique(['dedupe_key']);
            $table->dropColumn('dedupe_key');
        });
    }
};
