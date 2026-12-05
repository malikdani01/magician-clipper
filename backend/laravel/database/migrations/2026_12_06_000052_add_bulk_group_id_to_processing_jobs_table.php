<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * Full notification coverage (2026-12-06): bulk link jobs share
     * one batch id, so the notifier can replace up to 15 per-job
     * pushes + bell rows with ONE summary when the whole batch is
     * terminal. Null on every job created before this deploy (and on
     * single jobs) — those keep per-job notifications.
     */
    public function up(): void
    {
        Schema::table('processing_jobs', function (Blueprint $table) {
            $table->string('bulk_group_id')->nullable()->after('user_id');
            $table->index('bulk_group_id');
        });
    }

    public function down(): void
    {
        Schema::table('processing_jobs', function (Blueprint $table) {
            $table->dropIndex(['bulk_group_id']);
            $table->dropColumn('bulk_group_id');
        });
    }
};
