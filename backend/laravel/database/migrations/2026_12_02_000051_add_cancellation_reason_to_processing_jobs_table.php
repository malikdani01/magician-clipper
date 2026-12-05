<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * Notifications (2026-12-06): remember WHY a job was cancelled,
     * at the moment the cancel is requested — so the push + bell for
     * a cancellation finalised later by the worker (an in-flight job
     * goes to 'cancelling' and is only finalised when the worker
     * reports it) still carries the reason. The worker never knows
     * who cancelled: the user-facing cancel stores 'You cancelled
     * this job.', the admin cancel stores 'Cancelled by an admin.'.
     * Null on jobs cancelled before this batch (their push falls
     * back to a neutral reason) and on jobs never cancelled.
     */
    public function up(): void
    {
        Schema::table('processing_jobs', function (Blueprint $table) {
            $table->string('cancellation_reason', 255)->nullable();
        });
    }

    public function down(): void
    {
        Schema::table('processing_jobs', function (Blueprint $table) {
            $table->dropColumn('cancellation_reason');
        });
    }
};
