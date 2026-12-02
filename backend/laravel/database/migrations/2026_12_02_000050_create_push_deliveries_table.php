<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Web Push notifications (2026-12-02): one row per (job, event)
 * that was actually dispatched. The unique index is the dedupe
 * guard — a job transition is reported once even if the worker
 * reports it twice or the job is re-queued and runs again, so a
 * user never gets the same push twice. The counters record how
 * many of the owner's subscriptions were attempted / reached;
 * a failed send never blocks the job transition (PushDispatcher
 * catches everything).
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('push_deliveries', function (Blueprint $table) {
            $table->id();
            $table->foreignId('job_id')->constrained('processing_jobs')->cascadeOnDelete();
            $table->string('event', 30);
            $table->unsignedInteger('subscriptions_attempted')->default(0);
            $table->unsignedInteger('subscriptions_succeeded')->default(0);
            $table->text('error')->nullable();
            $table->timestamps();
            $table->unique(['job_id', 'event']);
            $table->index(['job_id', 'created_at']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('push_deliveries');
    }
};
