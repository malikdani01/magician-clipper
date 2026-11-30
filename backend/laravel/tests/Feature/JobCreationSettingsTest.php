<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class JobCreationSettingsTest extends TestCase
{
    use RefreshDatabase;

    private function payload(array $overrides = []): array
    {
        return array_merge([
            'platform' => 'tiktok',
            'aspect_ratio' => '9:16',
            'clip_count' => 3,
            'duration_mode' => 'exact',
            'duration_seconds' => 30,
            'captions_enabled' => true,
            'captions_language' => 'english',
            'caption_style' => 'punchy',
            'on_screen_text' => false,
            'job_type' => 'myself',
            'layout' => 'center_crop',
            'source_url' => 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        ], $overrides);
    }

    public function test_selection_mode_defaults_to_interesting_only(): void
    {
        $user = User::factory()->create();

        $this->actingAs($user, 'sanctum')
            ->postJson('/api/v1/jobs', $this->payload())
            ->assertStatus(201)
            ->assertJsonPath('job.settings.selection_mode', 'interesting_only');
    }

    public function test_selection_mode_fill_any_is_accepted_and_stored(): void
    {
        $user = User::factory()->create();

        $this->actingAs($user, 'sanctum')
            ->postJson('/api/v1/jobs', $this->payload(['selection_mode' => 'fill_any']))
            ->assertStatus(201)
            ->assertJsonPath('job.settings.selection_mode', 'fill_any');
    }

    public function test_selection_mode_invalid_is_rejected(): void
    {
        $user = User::factory()->create();

        $this->actingAs($user, 'sanctum')
            ->postJson('/api/v1/jobs', $this->payload(['selection_mode' => 'best_only']))
            ->assertStatus(422)
            ->assertJsonValidationErrors(['selection_mode']);
    }

    public function test_new_caption_styles_are_accepted(): void
    {
        $user = User::factory()->create();

        foreach (['kinetic', 'glow_pop'] as $style) {
            $this->actingAs($user, 'sanctum')
                ->postJson('/api/v1/jobs', $this->payload(['caption_style' => $style]))
                ->assertStatus(201)
                ->assertJsonPath('job.settings.caption_style', $style);
        }
    }

    public function test_unknown_caption_style_is_rejected(): void
    {
        $user = User::factory()->create();

        $this->actingAs($user, 'sanctum')
            ->postJson('/api/v1/jobs', $this->payload(['caption_style' => 'not-a-style']))
            ->assertStatus(422)
            ->assertJsonValidationErrors(['caption_style']);
    }

    /** Batch 1 (2026-11-25): all four enhancements default ON. */
    public function test_batch1_enhancements_default_on_when_omitted(): void
    {
        $user = User::factory()->create();

        $this->actingAs($user, 'sanctum')
            ->postJson('/api/v1/jobs', $this->payload())
            ->assertStatus(201)
            ->assertJsonPath('job.settings.auto_zoom', true)
            ->assertJsonPath('job.settings.face_tracking', true)
            ->assertJsonPath('job.settings.silence_removal', true)
            ->assertJsonPath('job.settings.filler_removal', true);
    }

    /** Batch 1: an explicit OFF is stored, not silently turned back on. */
    public function test_batch1_enhancements_explicit_false_is_stored(): void
    {
        $user = User::factory()->create();

        $this->actingAs($user, 'sanctum')
            ->postJson('/api/v1/jobs', $this->payload([
                'auto_zoom' => false,
                'face_tracking' => false,
                'silence_removal' => false,
                'filler_removal' => false,
            ]))
            ->assertStatus(201)
            ->assertJsonPath('job.settings.auto_zoom', false)
            ->assertJsonPath('job.settings.face_tracking', false)
            ->assertJsonPath('job.settings.silence_removal', false)
            ->assertJsonPath('job.settings.filler_removal', false);
    }

    /** Batch 1: a non-boolean value is rejected with 422. */
    public function test_batch1_enhancements_invalid_value_is_rejected(): void
    {
        $user = User::factory()->create();

        $this->actingAs($user, 'sanctum')
            ->postJson('/api/v1/jobs', $this->payload(['auto_zoom' => 'maybe']))
            ->assertStatus(422)
            ->assertJsonValidationErrors(['auto_zoom']);
    }

    /**
     * Batch 1: multipart (FormData) clients send booleans as the strings
     * "true"/"false"; the store must normalise them instead of 422ing.
     */
    public function test_batch1_enhancements_string_booleans_from_form_data_are_normalised(): void
    {
        $user = User::factory()->create();

        $this->actingAs($user, 'sanctum')
            ->post('/api/v1/jobs', $this->payload([
                'auto_zoom' => 'false',
                'face_tracking' => 'true',
                'silence_removal' => 'false',
                'filler_removal' => 'true',
            ]))
            ->assertStatus(201)
            ->assertJsonPath('job.settings.auto_zoom', false)
            ->assertJsonPath('job.settings.face_tracking', true)
            ->assertJsonPath('job.settings.silence_removal', false)
            ->assertJsonPath('job.settings.filler_removal', true);
    }

    /** Batch 2 (2026-11-25): headline style + caption position default to the pre-Batch-2 behaviour. */
    public function test_batch2_headline_style_and_caption_position_default(): void
    {
        $user = User::factory()->create();

        $this->actingAs($user, 'sanctum')
            ->postJson('/api/v1/jobs', $this->payload())
            ->assertStatus(201)
            ->assertJsonPath('job.settings.headline_style', 'bold_bar')
            ->assertJsonPath('job.settings.caption_position', 'bottom');
    }

    /** Batch 2: explicit non-default values are stored. */
    public function test_batch2_headline_style_and_caption_position_explicit_values_are_stored(): void
    {
        $user = User::factory()->create();

        $this->actingAs($user, 'sanctum')
            ->postJson('/api/v1/jobs', $this->payload([
                'headline_style' => 'big_centre',
                'caption_position' => 'top',
            ]))
            ->assertStatus(201)
            ->assertJsonPath('job.settings.headline_style', 'big_centre')
            ->assertJsonPath('job.settings.caption_position', 'top');

        $this->actingAs($user, 'sanctum')
            ->postJson('/api/v1/jobs', $this->payload([
                'headline_style' => 'lower_third',
                'caption_position' => 'middle',
            ]))
            ->assertStatus(201)
            ->assertJsonPath('job.settings.headline_style', 'lower_third')
            ->assertJsonPath('job.settings.caption_position', 'middle');
    }

    /** Batch 2: an unknown headline style or caption position is rejected with 422. */
    public function test_batch2_headline_style_and_caption_position_invalid_values_are_rejected(): void
    {
        $user = User::factory()->create();

        $this->actingAs($user, 'sanctum')
            ->postJson('/api/v1/jobs', $this->payload(['headline_style' => 'neon']))
            ->assertStatus(422)
            ->assertJsonValidationErrors(['headline_style']);

        $this->actingAs($user, 'sanctum')
            ->postJson('/api/v1/jobs', $this->payload(['caption_position' => 'sideways']))
            ->assertStatus(422)
            ->assertJsonValidationErrors(['caption_position']);
    }

    /** Batch 3 (2026-11-25): beat sync ON, no translation, 9:16-only export by default. */
    public function test_batch3_settings_default(): void
    {
        $user = User::factory()->create();

        $this->actingAs($user, 'sanctum')
            ->postJson('/api/v1/jobs', $this->payload())
            ->assertStatus(201)
            ->assertJsonPath('job.settings.beat_sync', true)
            ->assertJsonPath('job.settings.caption_translation', 'none')
            ->assertJsonPath('job.settings.export_ratios', ['9:16']);
    }

    /** Batch 3: explicit non-default values are stored. */
    public function test_batch3_explicit_values_are_stored(): void
    {
        $user = User::factory()->create();

        $this->actingAs($user, 'sanctum')
            ->postJson('/api/v1/jobs', $this->payload([
                'beat_sync' => false,
                'caption_translation' => 'ur',
                'export_ratios' => ['9:16', '1:1'],
            ]))
            ->assertStatus(201)
            ->assertJsonPath('job.settings.beat_sync', false)
            ->assertJsonPath('job.settings.caption_translation', 'ur')
            ->assertJsonPath('job.settings.export_ratios', ['9:16', '1:1']);

        $this->actingAs($user, 'sanctum')
            ->postJson('/api/v1/jobs', $this->payload([
                'caption_translation' => 'hi',
                'export_ratios' => ['9:16', '1:1', '16:9'],
            ]))
            ->assertStatus(201)
            ->assertJsonPath('job.settings.caption_translation', 'hi')
            ->assertJsonPath('job.settings.export_ratios', ['9:16', '1:1', '16:9']);
    }

    /** Batch 3: 9:16 is always in the export list, even when the client omits it. */
    public function test_batch3_export_ratios_always_include_9_16(): void
    {
        $user = User::factory()->create();

        $this->actingAs($user, 'sanctum')
            ->postJson('/api/v1/jobs', $this->payload(['export_ratios' => ['1:1']]))
            ->assertStatus(201)
            ->assertJsonPath('job.settings.export_ratios', ['9:16', '1:1']);
    }

    /** Batch 3: invalid values are rejected with 422. */
    public function test_batch3_invalid_values_are_rejected(): void
    {
        $user = User::factory()->create();

        $this->actingAs($user, 'sanctum')
            ->postJson('/api/v1/jobs', $this->payload(['beat_sync' => 'maybe']))
            ->assertStatus(422)
            ->assertJsonValidationErrors(['beat_sync']);

        // Batch 9 (2026-11-25): the translation list expanded from
        // none/ur/hi/en to 32 languages, so 'fr' is valid now — the
        // rejection case uses a code that is in no list.
        $this->actingAs($user, 'sanctum')
            ->postJson('/api/v1/jobs', $this->payload(['caption_translation' => 'xx']))
            ->assertStatus(422)
            ->assertJsonValidationErrors(['caption_translation']);

        $this->actingAs($user, 'sanctum')
            ->postJson('/api/v1/jobs', $this->payload(['export_ratios' => ['4:3']]))
            ->assertStatus(422)
            ->assertJsonValidationErrors(['export_ratios.0']);

        $this->actingAs($user, 'sanctum')
            ->postJson('/api/v1/jobs', $this->payload([
                'export_ratios' => ['9:16', '1:1', '16:9', '9:16'],
            ]))
            ->assertStatus(422)
            ->assertJsonValidationErrors(['export_ratios']);
    }

    /** Batch 3: all five new caption styles are accepted. */
    public function test_batch3_new_caption_styles_are_accepted(): void
    {
        $user = User::factory()->create();

        foreach (['word_zoom', 'word_fade', 'highlight_sweep', 'bounce_in', 'glitch_pop'] as $style) {
            $this->actingAs($user, 'sanctum')
                ->postJson('/api/v1/jobs', $this->payload(['caption_style' => $style]))
                ->assertStatus(201)
                ->assertJsonPath('job.settings.caption_style', $style);
        }
    }

    /**
     * Batch 3: multipart (FormData) clients send booleans as the strings
     * "true"/"false"; the store must normalise beat_sync like the Batch 1 flags.
     */
    public function test_batch3_beat_sync_string_boolean_from_form_data_is_normalised(): void
    {
        $user = User::factory()->create();

        $this->actingAs($user, 'sanctum')
            ->post('/api/v1/jobs', $this->payload(['beat_sync' => 'false']))
            ->assertStatus(201)
            ->assertJsonPath('job.settings.beat_sync', false);
    }

    // -- Required vs optional (user rule 2026-11-30) -----------------
    // Only the required fields are sent: platform, aspect_ratio,
    // clip_count, duration_mode, duration_seconds + a source. Every
    // optional setting omitted must fall back to its server default
    // and the job must still create (201) — an optional setting can
    // never block job creation again.

    public function test_job_with_only_required_fields_creates_with_defaults(): void
    {
        $user = User::factory()->create();

        $response = $this->actingAs($user, 'sanctum')->postJson('/api/v1/jobs', [
            'platform' => 'tiktok',
            'aspect_ratio' => '9:16',
            'clip_count' => 3,
            'duration_mode' => 'exact',
            'duration_seconds' => 20,
            'source_url' => 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        ]);

        $response->assertStatus(201);
        $settings = $response->json('job.settings');
        // Captions default OFF (user rule 2026-11-30).
        $this->assertFalse($settings['captions_enabled']);
        // Optional Batch 23 flags default OFF.
        $this->assertFalse($settings['ai_upscale']);
        $this->assertFalse($settings['faceless']);
        $this->assertFalse($settings['eye_contact']);
        // The default-ON enhancements stay ON.
        $this->assertTrue($settings['auto_zoom']);
        $this->assertTrue($settings['face_tracking']);
        $this->assertSame('720p', $settings['export_resolution']);
    }

    // The normalisation list is derived from JobSettingsRules, so
    // EVERY boolean field sent as a FormData string must validate.
    // This pins the 2026-11-30 422 (Batch 23 flags missing from the
    // old hard-coded list) for all current and future boolean fields.
    public function test_all_boolean_fields_as_form_data_strings_are_normalised(): void
    {
        $user = User::factory()->create();
        $payload = $this->payload();
        foreach (\App\Support\JobSettingsRules::booleanFields() as $field) {
            $payload[$field] = 'true';
        }
        // campaign_*_required need their text fields to be meaningful;
        // the strings above are enough to exercise normalisation.
        $payload['campaign_caption_required'] = 'false';
        $payload['campaign_hashtags_required'] = 'false';
        $payload['campaign_ost_required'] = 'false';

        $response = $this->actingAs($user, 'sanctum')->post('/api/v1/jobs', $payload);
        $response->assertStatus(201);
        $settings = $response->json('job.settings');
        foreach (\App\Support\JobSettingsRules::booleanFields() as $field) {
            $this->assertIsBool($settings[$field] ?? null, "setting {$field} must be a real boolean");
        }
        $this->assertTrue($settings['ai_upscale']);
        $this->assertTrue($settings['faceless']);
        $this->assertTrue($settings['eye_contact']);
        $this->assertFalse($settings['campaign_caption_required']);
    }

    // Captions: an explicit true still wins (saved presets / old
    // clients keep working); only an omitted field defaults OFF.
    public function test_captions_explicit_true_still_wins(): void
    {
        $user = User::factory()->create();

        $this->actingAs($user, 'sanctum')
            ->postJson('/api/v1/jobs', $this->payload(['captions_enabled' => true]))
            ->assertStatus(201)
            ->assertJsonPath('job.settings.captions_enabled', true);
    }

    // -- Min/Max duration mode (user rule 2026-11-30) ----------------
    // One unified range mode: clips land in [min, max], aiming at
    // duration_seconds (the wizard sends the midpoint). Old
    // 'minimum'/'maximum' stay accepted for old links and clones.

    public function test_min_max_mode_accepted_and_stored(): void
    {
        $user = User::factory()->create();

        $this->actingAs($user, 'sanctum')
            ->postJson('/api/v1/jobs', $this->payload([
                'duration_mode' => 'min_max',
                'duration_seconds' => 60,
                'duration_min_seconds' => 30,
                'duration_max_seconds' => 90,
            ]))
            ->assertStatus(201)
            ->assertJsonPath('job.settings.duration_mode', 'min_max')
            ->assertJsonPath('job.settings.duration_seconds', 60)
            ->assertJsonPath('job.settings.duration_min_seconds', 30)
            ->assertJsonPath('job.settings.duration_max_seconds', 90);
    }

    public function test_min_max_mode_without_both_bounds_is_rejected(): void
    {
        $user = User::factory()->create();

        $this->actingAs($user, 'sanctum')
            ->postJson('/api/v1/jobs', $this->payload([
                'duration_mode' => 'min_max',
                'duration_seconds' => 60,
                'duration_min_seconds' => 30,
            ]))
            ->assertStatus(422);
    }

    public function test_old_minimum_and_maximum_modes_still_accepted(): void
    {
        $user = User::factory()->create();

        foreach (['minimum', 'maximum'] as $mode) {
            $this->actingAs($user, 'sanctum')
                ->postJson('/api/v1/jobs', $this->payload([
                    'duration_mode' => $mode,
                    'duration_seconds' => 30,
                    'duration_min_seconds' => 20,
                    'duration_max_seconds' => 60,
                ]))
                ->assertStatus(201)
                ->assertJsonPath('job.settings.duration_mode', $mode);
        }
    }
}
