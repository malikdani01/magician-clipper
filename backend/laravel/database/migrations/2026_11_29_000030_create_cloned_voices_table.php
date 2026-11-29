<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Batch 22 (2026-11-29): cloned voices (voice cloning / overdub).
 *
 * cloned_voices: one row per voice a user created from a reference
 * recording. voice_id is the PROVIDER's voice id — the value the
 * job's voice_clone_id setting carries and the worker sends to the
 * provider's text-to-speech endpoint. sample_path is the local
 * reference recording (owner-only download); null when none was
 * kept. No key is stored here — the provider key lives on
 * voice_clone_settings (or in env).
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('cloned_voices', function (Blueprint $table) {
            $table->id();
            $table->foreignId('user_id')->constrained()->cascadeOnDelete();
            $table->string('name', 100);
            $table->string('provider', 50)->default('elevenlabs');
            $table->string('voice_id', 100);
            $table->string('sample_path', 500)->nullable();
            $table->timestamps();
            $table->index(['user_id', 'created_at']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('cloned_voices');
    }
};
