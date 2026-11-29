<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;

/**
 * Batch 22 (2026-11-29): a user's cloned voice (voice cloning /
 * overdub) — one row per voice they created from a reference
 * recording, via the voice-clone provider (ElevenLabs).
 *
 * voice_id is the PROVIDER's voice id — the value the job's
 * voice_clone_id setting carries and the worker sends to the
 * provider's text-to-speech endpoint. sample_path is the local
 * reference recording (served back to its owner only, over the
 * /voices/{id}/sample route); sample_url in toUserArray() is the
 * URL for that route, null when no sample was kept. No key is
 * stored here — the provider key lives on VoiceCloneSetting (or
 * in env) and is never returned by the API.
 */
class ClonedVoice extends Model
{
    use HasFactory;

    protected $fillable = [
        'user_id',
        'name',
        'provider',
        'voice_id',
        'sample_path',
    ];

    public function user()
    {
        return $this->belongsTo(User::class);
    }

    /**
     * The shape the API returns: everything the voices page needs.
     * sample_url is a download URL for the owner's reference
     * recording (null when none was kept).
     */
    public function toUserArray(): array
    {
        return [
            'id' => $this->id,
            'name' => $this->name,
            'provider' => $this->provider,
            'voice_id' => $this->voice_id,
            'sample_url' => $this->sample_path !== null
                ? url("/api/v1/voices/{$this->id}/sample")
                : null,
            'created_at' => $this->created_at?->toIso8601String(),
        ];
    }
}
