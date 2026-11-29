<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Batch 20 (2026-11-29): one row per webhook delivery ATTEMPT —
 * the honest audit trail for every webhook fire. A failed delivery
 * is retried once; both attempts are recorded here with the real
 * HTTP status (or the real error), never a claimed success.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('webhook_deliveries', function (Blueprint $table) {
            $table->id();
            $table->foreignId('webhook_subscription_id')->constrained()->cascadeOnDelete();
            $table->string('event', 64);
            $table->unsignedBigInteger('job_id')->nullable();
            $table->unsignedBigInteger('clip_id')->nullable();
            $table->unsignedTinyInteger('attempt')->default(1);
            $table->unsignedSmallInteger('status_code')->nullable();
            // First 500 chars of the subscriber's response body.
            $table->text('response_body')->nullable();
            $table->text('error')->nullable();
            $table->timestamp('delivered_at')->nullable();
            $table->timestamps();

            $table->index('webhook_subscription_id');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('webhook_deliveries');
    }
};
