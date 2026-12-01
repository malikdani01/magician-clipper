<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\LibraryMusic;
use App\Models\TrendingSound;
use App\Support\TrendingSoundService;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;

/**
 * Batch 25 (2026-12-01): TikTok trending sounds.
 *
 * GET /trending-sounds returns the live list when TikTok's feed
 * answers, or available:false with the exact upstream reason when
 * it does not — never a fake list. POST /trending-sounds/{sound}/save
 * downloads a cached sound's audio once and keeps it as a saved
 * Stock Library track, so a job's music bed never depends on the
 * TikTok audio URL still being live (same posture as
 * MediaLibraryController::storeMusic).
 */
class TrendingSoundController extends Controller
{
    private const MAX_MUSIC_BYTES = 20 * 1024 * 1024;

    /** GET /api/v1/trending-sounds — the cached list, or the honest unavailable answer. */
    public function index(Request $request)
    {
        return response()->json(TrendingSoundService::list());
    }

    /**
     * POST /api/v1/trending-sounds/{sound}/save — save a cached
     * trending sound as a Stock Library track (downloaded once,
     * ffprobe-validated as audio). The track's licence is
     * 'tiktok-sound': a TikTok sound is licensed for use on TikTok,
     * not a Creative Commons track — the library says so plainly
     * (LibraryMusic::licenseDisplayName / commercialUseAllowed).
     */
    public function save(Request $request, TrendingSound $sound)
    {
        if ($sound->play_url === null || ! str_starts_with($sound->play_url, 'https://')) {
            return response()->json([
                'error' => 'validation_error',
                'message' => 'This sound has no playable audio URL to save.',
            ], 422);
        }

        // A track the user already saved from this sound is returned
        // as-is — a double click must not make a second copy.
        $existing = LibraryMusic::query()
            ->where('user_id', $request->user()->id)
            ->where('source_url', $sound->play_url)
            ->first();
        if ($existing !== null) {
            return response()->json(['track' => $existing->toUserArray()]);
        }

        $tmpPath = tempnam(sys_get_temp_dir(), 'clipper-trending-');
        try {
            $response = Http::timeout(30)->sink($tmpPath)->get($sound->play_url);
        } catch (\Throwable $e) {
            @unlink($tmpPath);

            return response()->json([
                'error' => 'download_failed',
                'message' => 'Could not download the sound: '.$e->getMessage(),
            ], 422);
        }
        if (! $response->successful() || ! is_file($tmpPath)) {
            @unlink($tmpPath);

            return response()->json([
                'error' => 'download_failed',
                'message' => 'Could not download the sound (HTTP '.$response->status().').',
            ], 422);
        }
        if (filesize($tmpPath) > self::MAX_MUSIC_BYTES) {
            @unlink($tmpPath);

            return response()->json([
                'error' => 'validation_error',
                'message' => 'That sound is larger than 20 MB.',
            ], 422);
        }
        if (! $this->probeAudio($tmpPath)) {
            @unlink($tmpPath);

            return response()->json([
                'error' => 'validation_error',
                'message' => 'The downloaded file is not an audio file.',
            ], 422);
        }

        $extension = strtolower(pathinfo(parse_url($sound->play_url, PHP_URL_PATH) ?? '', PATHINFO_EXTENSION));
        if (! in_array($extension, ['mp3', 'wav', 'm4a', 'ogg', 'flac'], true)) {
            $extension = 'mp3';
        }
        $relativePath = 'library_music/'.$request->user()->id.'/'.Str::uuid()->toString().'.'.$extension;
        Storage::disk('local')->put($relativePath, file_get_contents($tmpPath));
        @unlink($tmpPath);

        $track = LibraryMusic::create([
            'user_id' => $request->user()->id,
            'title' => $sound->title,
            'creator' => $sound->author,
            'license' => 'tiktok-sound',
            'license_url' => $sound->music_id !== null
                ? 'https://www.tiktok.com/music/'.rawurlencode($sound->title).'-'.$sound->music_id
                : null,
            'source_url' => $sound->play_url,
            'local_path' => $relativePath,
            'file_size_bytes' => Storage::disk('local')->size($relativePath),
            'duration_seconds' => null,
        ]);

        return response()->json(['track' => $track->toUserArray()], 201);
    }

    /** ffprobe: the file must really be audio (same posture as the music-bed upload). */
    private function probeAudio(string $absolutePath): bool
    {
        $ffprobe = trim((string) shell_exec('command -v ffprobe'));
        if ($ffprobe === '') {
            return false;
        }
        $output = shell_exec(escapeshellarg($ffprobe).' -v error -show_entries stream=codec_type -of csv=p=0 '.escapeshellarg($absolutePath).' 2>&1');

        return $output !== null && str_contains($output, 'audio');
    }
}
