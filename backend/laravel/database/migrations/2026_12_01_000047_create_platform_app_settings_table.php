<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Batch 26 (2026-12-01): the user's own developer-app
 * credentials for TikTok / Instagram OAuth.
 *
 * There are NO developer apps yet — until the user creates one
 * (TikTok for Developers / Meta for Developers) and pastes its
 * Client ID + Client Secret here, the Connected Accounts page
 * shows "not configured" and the Connect button honestly refuses
 * (422 app_not_configured). The credentials are the user's own:
 * stored ENCRYPTED, never returned by the API (toUserArray()
 * exposes only has_client_id / has_client_secret), never logged.
 * The redirect URI the developer app must allow-list is derived
 * from the API host (see PlatformAppSetting::redirectUri()) —
 * it is public, not a secret.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('platform_app_settings', function (Blueprint $table) {
            $table->id();
            $table->foreignId('user_id')->constrained('users')->cascadeOnDelete();
            $table->string('platform', 20);
            $table->text('client_id')->nullable();
            $table->text('client_secret')->nullable();
            $table->timestamps();
            $table->unique(['user_id', 'platform']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('platform_app_settings');
    }
};
