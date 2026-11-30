<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Batch 23 (2026-11-30): AI avatars / digital twins.
 *
 * avatars: one row per avatar a user registered from an avatar
 * provider (HeyGen, D-ID, Synthesia). provider_avatar_id is the
 * PROVIDER's avatar id — the value the worker would send to the
 * provider's video API. preview_image_url is an optional still
 * the user pasted; settings is provider-specific JSON. No key is
 * stored here — the provider key lives on
 * avatar_provider_settings (or in env).
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('avatars', function (Blueprint $table) {
            $table->id();
            $table->foreignId('user_id')->constrained()->cascadeOnDelete();
            $table->string('name', 100);
            $table->string('provider', 50)->default('heygen');
            $table->string('provider_avatar_id', 200)->nullable();
            $table->string('preview_image_url', 500)->nullable();
            $table->json('settings')->nullable();
            $table->timestamps();
            $table->index(['user_id', 'created_at']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('avatars');
    }
};
