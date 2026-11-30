<?php

namespace App\Support;

use App\Models\Avatar;

/**
 * Batch 23 (2026-11-30): honest server capability flags for the
 * web UI (GET /api/v1/capabilities). Every flag states what THIS
 * server can actually do, from measured evidence — never from
 * hope. The web UI reads these and shows the honest note next to
 * the toggle instead of offering a feature the server cannot run.
 *
 * Evidence (local proof, 2026-11-30 — see the Batch 23 report):
 * - 4K export: DISABLED. The proof failed: a bare 15s 2160p
 *   encode needed ~2.6 GB RAM and ~6 minutes, and the full
 *   pipeline (job 140, vidstab + denoise + zoompan + captions)
 *   ran out of memory and the job failed. The flag is FALSE
 *   here; set CLIPPER_EXPORT_4K=1 in the environment to enable
 *   it on a larger server. The render path itself is real and
 *   stays in the worker, gated by the same flag.
 * - AI upscaling: FALSE — true AI upscaling needs a GPU, and no
 *   GPU exists here (no VPS yet; Contabo decision pending).
 * - Eye-contact correction: FALSE — no genuine CPU gaze-correction
 *   method exists (scoring works, see the worker's Haar gaze
 *   scorer; moving the eyes needs a model). Scoring itself is
 *   always computed and is NOT gated by this flag.
 * - Avatar providers: the provider list + whether THIS user has a
 *   key saved for each (the controller fills `configured` per
 *   user; the list itself is static).
 */
class ServerCapabilities
{
    public const AI_UPSCALE_REASON =
        'AI upscaling needs a GPU — this server has none (no VPS yet).';

    public const EYE_CONTACT_CORRECTION_REASON =
        'Eye-contact correction needs a gaze-redirection model — none runs on this CPU-only server. Gaze is scored, not corrected.';

    public const EXPORT_4K_REASON =
        '4K export is disabled on this server — a 15s 2160p clip needed ~2.6 GB RAM and ~6 minutes for the bare encode alone, and the full render pipeline ran out of memory and failed (proven 2026-11-30, job 140). Enable on a larger server with CLIPPER_EXPORT_4K=1.';

    /**
     * Whether 4K export is enabled on this server. Default OFF —
     * the Batch 23 proof showed the 2160p pipeline OOMs on this
     * CPU-only box. Env override CLIPPER_EXPORT_4K=1 enables it
     * (e.g. on a larger VPS); any other value keeps it off.
     */
    public static function export4kEnabled(): bool
    {
        $env = trim((string) env('CLIPPER_EXPORT_4K', ''));
        if ($env !== '') {
            return in_array(strtolower($env), ['1', 'true', 'yes', 'on'], true);
        }

        return false;
    }

    public static function export4kReason(): ?string
    {
        return self::export4kEnabled() ? null : self::EXPORT_4K_REASON;
    }

    /**
     * The full capabilities payload (avatar `configured` flags
     * are filled in by the controller, per user).
     */
    public static function all(): array
    {
        return [
            'export_4k' => self::export4kEnabled(),
            'export_4k_reason' => self::export4kReason(),
            'ai_upscale' => false,
            'ai_upscale_reason' => self::AI_UPSCALE_REASON,
            'eye_contact_correction' => false,
            'eye_contact_correction_reason' => self::EYE_CONTACT_CORRECTION_REASON,
            'avatar_providers' => array_map(fn (string $provider) => [
                'id' => $provider,
                'capabilities' => Avatar::PROVIDER_CAPABILITIES[$provider] ?? [],
                'configured' => false,
            ], Avatar::PROVIDERS),
        ];
    }
}
