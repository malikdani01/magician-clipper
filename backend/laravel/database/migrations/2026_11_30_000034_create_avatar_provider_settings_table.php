<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Batch 23 (2026-11-30): the user's AI-avatar provider key.
 *
 * avatar_provider_settings: one row per user — their own provider
 * API key (stored ENCRYPTED, never returned by the API) + the
 * provider name. Mirrors voice_clone_settings (same contract):
 * the worker fetches the key per job over the Muse-guarded
 * /muse/jobs/{job}/avatar endpoint, only when that job has an
 * avatar_id set.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('avatar_provider_settings', function (Blueprint $table) {
            $table->id();
            $table->foreignId('user_id')->constrained()->cascadeOnDelete();
            $table->string('provider', 50)->default('heygen');
            $table->text('api_key')->nullable();
            $table->timestamps();
            $table->unique('user_id');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('avatar_provider_settings');
    }
};
