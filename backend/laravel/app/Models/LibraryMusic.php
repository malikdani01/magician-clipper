<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;

/**
 * Batch 21 (2026-11-29): one music track the user saved from the
 * Stock Library (Openverse — openly licensed audio, CC licence).
 *
 * The track file itself is downloaded ONCE by the server into
 * storage/app/library_music/{user_id}/ and kept there, so a job's
 * music bed never depends on a third-party URL still being live.
 * The row records the track's real licence (slug + URL) and its
 * attribution text, shown in the library and on the job — a track
 * is never presented as more permissive than its licence allows.
 * The source URL is the Openverse result URL the track came from
 * (for credit), never a user-invented address.
 */
class LibraryMusic extends Model
{
    use HasFactory;

    protected $fillable = [
        'user_id',
        'title',
        'creator',
        'license',
        'license_url',
        'source_url',
        'local_path',
        'file_size_bytes',
        'duration_seconds',
    ];

    protected function casts(): array
    {
        return [
            'file_size_bytes' => 'integer',
            'duration_seconds' => 'float',
        ];
    }

    public function user()
    {
        return $this->belongsTo(User::class);
    }

    /**
     * The shape the API returns: everything the library needs,
     * including the licence and the attribution line the user must
     * keep when they publish a video with this track.
     */
    public function toUserArray(): array
    {
        return [
            'id' => $this->id,
            'title' => $this->title,
            'creator' => $this->creator,
            'license' => $this->license,
            'license_name' => $this->licenseName(),
            'license_url' => $this->license_url,
            'source_url' => $this->source_url,
            'file_size_bytes' => $this->file_size_bytes,
            'duration_seconds' => $this->duration_seconds,
            'attribution' => $this->attribution(),
            'commercial_use_allowed' => $this->commercialUseAllowed(),
            'created_at' => $this->created_at,
        ];
    }

    /**
     * The attribution line for this track, in the form Openverse
     * itself reports it ("Title" by Creator is licensed under
     * LICENCE). Shown in the library and on the job page — the
     * user keeps it when they publish.
     */
    public function attribution(): string
    {
        $title = trim((string) $this->title) !== '' ? $this->title : 'Untitled track';
        $creator = trim((string) $this->creator) !== '' ? $this->creator : 'Unknown artist';

        // Batch 25: a TikTok sound's attribution names the platform
        // licence instead of a Creative Commons one.
        if (strtolower((string) $this->license) === 'tiktok-sound') {
            return "\"{$title}\" by {$creator} — a TikTok sound, licensed for use on TikTok.";
        }

        return "\"{$title}\" by {$creator} is licensed under {$this->licenseName()}.";
    }

    /** Human name for the licence slug (e.g. "by-nc-nd" -> "CC BY-NC-ND 3.0"). */
    public function licenseName(): string
    {
        return self::licenseDisplayName((string) $this->license);
    }

    public static function licenseDisplayName(string $slug): string
    {
        $names = [
            'by' => 'CC BY',
            'by-sa' => 'CC BY-SA',
            'by-nc' => 'CC BY-NC',
            'by-nd' => 'CC BY-ND',
            'by-nc-sa' => 'CC BY-NC-SA',
            'by-nc-nd' => 'CC BY-NC-ND',
            'cc0' => 'CC0 (Public Domain)',
            'pdm' => 'Public Domain Mark',
            // Batch 25: a TikTok trending sound — licensed by TikTok
            // for use on TikTok, not a Creative Commons track. The
            // name says so plainly instead of claiming a CC licence.
            'tiktok-sound' => 'TikTok sound',
        ];

        return $names[strtolower($slug)] ?? strtoupper($slug);
    }

    /**
     * True when the licence allows commercial use: any CC licence
     * WITHOUT the NonCommercial (-nc-) element, plus CC0 / Public
     * Domain. A track that forbids commercial use is still usable
     * for personal videos — the library says so plainly instead
     * of hiding the restriction.
     */
    public function commercialUseAllowed(): bool
    {
        $slug = strtolower((string) $this->license);

        // Batch 25: a TikTok sound is licensed for TikTok use, not
        // for commercial use elsewhere — never claim otherwise.
        if ($slug === 'tiktok-sound') {
            return false;
        }

        return ! str_contains($slug, 'nc');
    }
}
