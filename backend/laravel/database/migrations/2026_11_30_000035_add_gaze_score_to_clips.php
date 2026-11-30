<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Batch 23 (2026-11-30): eye-contact / gaze scoring per clip.
 *
 * gaze_score (0–100, null = no face found / not measured) is the
 * worker's measured share of sampled frames in which the speaker's
 * eyes look at the camera (Haar face + eye cascades, pupil offset
 * from eye centre — CPU only, no model). gaze_faces is how many
 * sampled frames actually had a face, so a score of 0 with 0 faces
 * reads as "no face to score", never as "looking away". The
 * CORRECTION (moving the eyes) is a separate setting — no genuine
 * CPU method exists, so it stays honestly unavailable.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('clips', function (Blueprint $table) {
            $table->integer('gaze_score')->nullable();
            $table->integer('gaze_faces')->nullable();
        });
    }

    public function down(): void
    {
        Schema::table('clips', function (Blueprint $table) {
            $table->dropColumn(['gaze_score', 'gaze_faces']);
        });
    }
};
