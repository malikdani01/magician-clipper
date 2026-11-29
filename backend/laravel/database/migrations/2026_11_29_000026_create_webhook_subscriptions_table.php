<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Batch 20 (2026-11-29): webhook subscriptions — a user registers a
 * URL + the events they want (job.ready / job.failed / clip.ready)
 * and the Clipper POSTs a signed JSON payload there when the event
 * fires. The per-subscription secret is stored ENCRYPTED and is
 * shown to the user exactly once, at creation; it signs every
 * delivery (HMAC-SHA256, X-Magician-Signature).
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('webhook_subscriptions', function (Blueprint $table) {
            $table->id();
            $table->foreignId('user_id')->constrained()->cascadeOnDelete();
            $table->string('url', 2048);
            // JSON array of event names, e.g. ["job.ready"].
            $table->json('events');
            // HMAC secret, encrypted at rest; shown once at creation.
            $table->text('secret');
            $table->boolean('active')->default(true);
            $table->timestamp('last_delivery_at')->nullable();
            $table->timestamps();

            $table->index('user_id');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('webhook_subscriptions');
    }
};
