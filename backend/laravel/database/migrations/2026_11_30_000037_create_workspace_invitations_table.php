<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Batch 23 (2026-11-30): workspace invitations.
 *
 * workspace_invitations: one row per invite. token is a random
 * bearer string (unique) the invitee uses to accept; it is never
 * a login credential — accepting still requires an authenticated
 * session whose email matches the invited email exactly.
 * expires_at is 7 days after creation. accepted_at is null until
 * the invite is accepted; an accepted or expired invitation can
 * never be accepted again (honest 422, never a silent re-add).
 *
 * DECISION (documented, see WorkspaceController::invite): an
 * invitation does NOT create a membership by itself, even when
 * the invited email already belongs to a registered user.
 * Membership happens only on accept. That keeps one code path
 * (invite -> accept -> member) and means an invitee who never
 * accepts never sees the workspace — no surprise access.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('workspace_invitations', function (Blueprint $table) {
            $table->id();
            $table->foreignId('workspace_id')->constrained()->cascadeOnDelete();
            $table->string('email', 255);
            $table->string('role', 20)->default('viewer');
            $table->string('token', 100)->unique();
            $table->foreignId('invited_by')->constrained('users')->cascadeOnDelete();
            $table->timestamp('expires_at');
            $table->timestamp('accepted_at')->nullable();
            $table->timestamps();
            $table->index(['workspace_id', 'email']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('workspace_invitations');
    }
};
