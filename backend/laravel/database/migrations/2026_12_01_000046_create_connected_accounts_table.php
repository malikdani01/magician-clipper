<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Batch 26 (2026-12-01): connected social accounts.
 *
 * One row per (user, platform) — TikTok or Instagram. The row is
 * created ONLY by a real OAuth callback (see
 * ConnectedAccountController): the access token comes from the
 * platform, never typed in by hand, never invented. Tokens are
 * stored ENCRYPTED (Laravel's encrypted cast) and are never
 * returned by the API — toUserArray() exposes only the account
 * name/handle, status and whether a token exists.
 *
 * status: 'connected' (token believed usable), 'token_expired'
 * (the platform rejected the token or its expiry passed — the
 * user must reconnect), 'disconnected' (reserved; disconnect
 * deletes the row instead, so this is for future use).
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('connected_accounts', function (Blueprint $table) {
            $table->id();
            $table->foreignId('user_id')->constrained('users')->cascadeOnDelete();
            $table->string('platform', 20);
            $table->string('platform_user_id')->nullable();
            $table->string('account_name')->nullable();
            $table->string('account_handle')->nullable();
            $table->text('access_token')->nullable();
            $table->text('refresh_token')->nullable();
            $table->dateTime('token_expires_at')->nullable();
            $table->json('scopes')->nullable();
            $table->string('status', 20)->default('connected');
            $table->text('last_error')->nullable();
            $table->dateTime('connected_at')->nullable();
            $table->timestamps();
            $table->unique(['user_id', 'platform']);
            $table->index(['user_id', 'status']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('connected_accounts');
    }
};
