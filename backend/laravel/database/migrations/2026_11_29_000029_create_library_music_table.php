<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Batch 21 (2026-11-29): music tracks the user saved from the
 * Stock Library (Openverse — openly licensed audio). One row per
 * saved track, per user; the file itself lives under
 * storage/app/library_music/{user_id}/.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('library_music', function (Blueprint $table) {
            $table->id();
            $table->foreignId('user_id')->constrained()->cascadeOnDelete();
            $table->string('title', 500);
            $table->string('creator', 500)->nullable();
            $table->string('license', 50);
            $table->string('license_url', 500)->nullable();
            $table->string('source_url', 1000);
            $table->string('local_path', 500);
            $table->unsignedBigInteger('file_size_bytes')->nullable();
            $table->float('duration_seconds')->nullable();
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('library_music');
    }
};
