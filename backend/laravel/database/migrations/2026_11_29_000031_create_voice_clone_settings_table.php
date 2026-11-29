<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Batch 22 (2026-11-29): the user's voice-clone provider key.
 *
 * voice_clone_settings: one row per user — their own provider API
 * key (stored ENCRYPTED, never returned by the API) + the provider
 * name. Mirrors stock_footage_settings (same contract): the worker
 * fetches the key per job over the Muse-guarded
 * /muse/jobs/{job}/voice-clone-key endpoint, only when that job
 * has a voice clone / overdub on.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('voice_clone_settings', function (Blueprint $table) {
            $table->id();
            $table->foreignId('user_id')->constrained()->cascadeOnDelete();
            $table->string('provider', 50)->default('elevenlabs');
            $table->text('api_key')->nullable();
            $table->timestamps();
            $table->unique('user_id');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('voice_clone_settings');
    }
};
