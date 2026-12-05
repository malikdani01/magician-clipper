<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * Full notification coverage (2026-12-06): the due-post
     * reminder marker. A scheduled post whose scheduled_at has
     * passed is reminded ONCE — the sweep sets reminded_at when it
     * notifies, and only rows with reminded_at NULL are reminded.
     * (The row itself stays 'scheduled' until the user posts or
     * cancels it; nothing is ever auto-posted.)
     */
    public function up(): void
    {
        Schema::table('scheduled_posts', function (Blueprint $table) {
            $table->timestamp('reminded_at')->nullable()->after('scheduled_at');
        });
    }

    public function down(): void
    {
        Schema::table('scheduled_posts', function (Blueprint $table) {
            $table->dropColumn('reminded_at');
        });
    }
};
