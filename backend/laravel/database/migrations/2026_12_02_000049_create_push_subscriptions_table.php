<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Web Push notifications (2026-12-02): one row per (user, browser
 * endpoint). The endpoint is the push service URL the browser got
 * from pushManager.subscribe(); p256dh/auth are the browser's
 * encryption keys for that subscription (RFC 8291). They are
 * opaque key material, not secrets the user typed — they are
 * stored as given and never returned by the API (the list endpoint
 * exposes only the endpoint + label + created date). Deleting the
 * row is the unsubscribe; a 410/404 from the push service also
 * deletes it (PushDispatcher prunes dead endpoints).
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('push_subscriptions', function (Blueprint $table) {
            $table->id();
            $table->foreignId('user_id')->constrained('users')->cascadeOnDelete();
            $table->text('endpoint');
            $table->string('p256dh', 255);
            $table->string('auth', 255);
            $table->string('label', 100)->nullable();
            $table->string('user_agent', 255)->nullable();
            $table->timestamps();
            $table->unique(['user_id', 'endpoint']);
            $table->index(['user_id', 'created_at']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('push_subscriptions');
    }
};
