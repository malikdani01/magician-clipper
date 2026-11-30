<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Batch 23 (2026-11-30): team workspaces.
 *
 * workspaces: one row per team (or personal) workspace. owner_id is
 * the user who created it. is_personal marks the workspace every
 * user automatically gets (see User::personalWorkspace()) — a
 * personal workspace can never be deleted, and it is the only
 * workspace whose membership is just its owner.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('workspaces', function (Blueprint $table) {
            $table->id();
            $table->string('name', 100);
            $table->foreignId('owner_id')->constrained('users')->cascadeOnDelete();
            $table->boolean('is_personal')->default(false);
            $table->timestamps();
            $table->index(['owner_id', 'created_at']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('workspaces');
    }
};
