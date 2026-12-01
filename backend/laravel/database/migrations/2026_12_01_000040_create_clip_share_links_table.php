<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Batch 24 (2026-12-01): shareable clip links.
 *
 * One row per public link to one clip. The link itself is an
 * HMAC-signed token (clip id + expiry, keyed by APP_KEY) — the
 * token is never stored, only its SHA-256 hash, so a database
 * read alone cannot mint a link. Revocation is a timestamp on
 * the row (the token then answers 410, not 404, so the holder
 * learns it was revoked rather than guessing). Deleting the clip
 * deletes its links (cascade).
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('clip_share_links', function (Blueprint $table) {
            $table->id();
            $table->foreignId('clip_id')->constrained('clips')->cascadeOnDelete();
            $table->string('token_hash', 64)->unique();
            $table->timestamp('expires_at');
            $table->timestamp('revoked_at')->nullable();
            $table->foreignId('created_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamps();
            $table->index('clip_id');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('clip_share_links');
    }
};
