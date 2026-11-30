<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Batch 23 (2026-11-30): projects belong to a workspace.
 *
 * Adds a NULLABLE workspace_id to projects. NULL means "the
 * owner's personal workspace" — resolved in code
 * (Project::resolveWorkspace()), never by mass-updating existing
 * rows. Existing projects therefore keep working exactly as
 * before, with no data backfill. Deleting a workspace sets the
 * column to null only if a project somehow still points at it —
 * in practice WorkspaceController::destroy refuses to delete a
 * workspace that still has projects, so this is defence in depth.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('projects', function (Blueprint $table) {
            $table->foreignId('workspace_id')->nullable()->after('user_id')
                ->constrained('workspaces')->nullOnDelete();
            $table->index('workspace_id');
        });
    }

    public function down(): void
    {
        Schema::table('projects', function (Blueprint $table) {
            $table->dropForeign(['workspace_id']);
            $table->dropIndex(['workspace_id']);
            $table->dropColumn('workspace_id');
        });
    }
};
