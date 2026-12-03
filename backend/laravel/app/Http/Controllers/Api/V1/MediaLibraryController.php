<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\LibraryMusic;
use App\Models\StockFootageSetting;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;

/**
 * Batch 21 (2026-11-29): the Stock Library — properly licensed,
 * free-to-use music tracks and stock clips the user can pick for
 * a job.
 *
 * - Stock clips come from Pexels (videos API) with the user's own
 *   free key (the same key as B-roll — Stock Library page).
 *   No key = an honest 422 pointing at the Stock Library page, never
 *   a fake result. Licence shown on every item: Pexels Licence,
 *   free for personal and commercial use, no attribution required.
 * - Music comes from Openverse (api.openverse.org, no key) — openly
 *   licensed audio (Creative Commons). Only licences that allow
 *   commercial use AND modification are offered (the user's videos
 *   earn money and the track is mixed under speech), and every
 *   track shows its real licence + attribution line. Openverse
 *   unreachable = an honest 502, never fake tracks.
 * - A picked track is downloaded ONCE by the server and kept in
 *   storage (library_music/{user_id}/), so a job's music bed never
 *   depends on a third-party URL still being live. The download
 *   URL is checked before fetching (https only, never a private /
 *   loopback address) and the file is ffprobe-validated as audio
 *   before anything is stored.
 */
class MediaLibraryController extends Controller
{
    public const PEXELS_SEARCH_URL = 'https://api.pexels.com/videos/search';
    public const OPENVERSE_AUDIO_URL = 'https://api.openverse.org/v1/audio/';
    public const PEXELS_LICENSE_URL = 'https://www.pexels.com/license/';
    public const MAX_MUSIC_BYTES = 20 * 1024 * 1024;

    /**
     * GET /api/v1/library/stock?q=…&orientation=portrait|landscape|square&page=…
     * Search Pexels videos with the user's saved key.
     */
    public function stock(Request $request)
    {
        $validated = $request->validate([
            'q' => ['required', 'string', 'max:100'],
            'orientation' => ['sometimes', 'string', 'in:portrait,landscape,square'],
            'page' => ['sometimes', 'integer', 'min:1', 'max:10'],
        ]);

        $settings = StockFootageSetting::where('user_id', $request->user()->id)->first();
        if ($settings === null || empty($settings->api_key)) {
            return response()->json([
                'error' => 'no_pexels_key',
                'message' => 'No Pexels API key saved yet — save your free key on the Stock Library page, then search again.',
                'needs_key' => true,
            ], 422);
        }

        try {
            $response = Http::withHeaders([
                'Authorization' => $settings->api_key,
            ])->timeout(15)->get(self::PEXELS_SEARCH_URL, [
                'query' => $validated['q'],
                'orientation' => $validated['orientation'] ?? null,
                'per_page' => 12,
                'page' => $validated['page'] ?? 1,
            ]);
        } catch (\Throwable $e) {
            return response()->json([
                'error' => 'pexels_unreachable',
                'message' => 'Could not reach Pexels: '.$e->getMessage(),
            ], 502);
        }

        if ($response->status() === 401) {
            return response()->json([
                'error' => 'pexels_unauthorized',
                'message' => 'Pexels rejected the saved key (401) — check the key on the Stock Library page.',
                'needs_key' => true,
            ], 422);
        }
        if (! $response->successful()) {
            return response()->json([
                'error' => 'pexels_error',
                'message' => "Pexels returned HTTP {$response->status()} — try again.",
            ], 502);
        }

        $items = [];
        foreach ($response->json('videos') ?? [] as $video) {
            $file = $this->pickStockFile($video['video_files'] ?? []);
            if ($file === null) {
                continue;
            }
            $items[] = [
                'id' => $video['id'] ?? null,
                'title' => $video['user']['name'] ?? 'Pexels video',
                'author' => $video['user']['name'] ?? null,
                'author_url' => $video['user']['url'] ?? null,
                'preview_url' => $video['image'] ?? null,
                'file_url' => $file['link'],
                'source_url' => $video['url'] ?? null,
                'duration_seconds' => $video['duration'] ?? null,
                'width' => $file['width'] ?? null,
                'height' => $file['height'] ?? null,
                'license' => 'Pexels License',
                'license_url' => self::PEXELS_LICENSE_URL,
                'commercial_use_allowed' => true,
            ];
        }

        return response()->json([
            'items' => $items,
            'total_results' => $response->json('total_results'),
            'source' => 'Pexels',
            'license' => 'Pexels License — free for personal and commercial use, no attribution required.',
        ]);
    }

    /**
     * The downloadable MP4 for one Pexels video: the largest file
     * at or under 1080p (small enough to download fast, sharp
     * enough to overlay), else the smallest file available.
     */
    private function pickStockFile(array $files): ?array
    {
        $mp4 = array_values(array_filter($files, fn ($f) =>
            ($f['file_type'] ?? '') === 'video/mp4'
            && ! empty($f['link'])
            && ! empty($f['height'])
        ));
        if ($mp4 === []) {
            return null;
        }
        usort($mp4, fn ($a, $b) => ((int) $a['height']) <=> ((int) $b['height']));
        foreach (array_reverse($mp4) as $file) {
            if ((int) $file['height'] <= 1080) {
                return $file;
            }
        }

        return $mp4[0];
    }

    /**
     * GET /api/v1/library/music?q=…&page=…
     * Search Openverse audio. Only licences that allow commercial
     * use and modification are requested — the user's videos earn
     * money and the track is mixed under speech.
     *
     * SFX search uses this same endpoint with no category param:
     * Openverse rejects category=sound with HTTP 400, and
     * category=sound_effect matches nothing (the indexed audio
     * records carry no category), so the query terms themselves
     * select sound effects ("whoosh", "pop", …). Do NOT re-add a
     * category passthrough here — see the 2026-12-04 SFX fix.
     */
    public function music(Request $request)
    {
        $validated = $request->validate([
            'q' => ['required', 'string', 'max:100'],
            'page' => ['sometimes', 'integer', 'min:1', 'max:10'],
        ]);

        try {
            $openverseParams = [
                'q' => $validated['q'],
                'page' => $validated['page'] ?? 1,
                'page_size' => 12,
                'license_type' => 'commercial,modification',
            ];
            $response = Http::timeout(15)->get(self::OPENVERSE_AUDIO_URL, $openverseParams);
        } catch (\Throwable $e) {
            return response()->json([
                'error' => 'openverse_unreachable',
                'message' => 'Could not reach Openverse: '.$e->getMessage(),
            ], 502);
        }

        if (! $response->successful()) {
            return response()->json([
                'error' => 'openverse_error',
                'message' => "Openverse returned HTTP {$response->status()} — try again.",
            ], 502);
        }

        $items = [];
        foreach ($response->json('results') ?? [] as $track) {
            $url = $track['url'] ?? null;
            if (! is_string($url) || $url === '') {
                continue;
            }
            $license = strtolower((string) ($track['license'] ?? ''));
            if ($license === '') {
                continue;
            }
            $durationMs = $track['duration'] ?? null;
            $items[] = [
                'id' => $track['id'] ?? null,
                'title' => $track['title'] ?? 'Untitled track',
                'creator' => $track['creator'] ?? null,
                'creator_url' => $track['creator_url'] ?? null,
                'audio_url' => $url,
                'source_url' => $track['foreign_landing_url'] ?? null,
                'duration_seconds' => is_numeric($durationMs) ? round(((float) $durationMs) / 1000, 1) : null,
                'license' => $license,
                'license_name' => LibraryMusic::licenseDisplayName($license),
                'license_url' => $track['license_url'] ?? null,
                'license_version' => $track['license_version'] ?? null,
                'attribution' => $track['attribution'] ?? null,
                // The search already filters to commercial +
                // modification licences; the flag is recomputed
                // here so the UI never trusts the filter alone.
                'commercial_use_allowed' => ! str_contains($license, 'nc'),
                'provider' => $track['provider'] ?? 'Openverse',
            ];
        }

        return response()->json([
            'items' => $items,
            'result_count' => $response->json('result_count'),
            'source' => 'Openverse',
            'license_note' => 'Only Creative Commons tracks that allow commercial use and modification are shown. Each track keeps its real licence and attribution.',
        ]);
    }

    /**
     * GET /api/v1/library/music/saved — my saved tracks, newest first.
     */
    public function myMusic(Request $request)
    {
        $tracks = LibraryMusic::where('user_id', $request->user()->id)
            ->latest()
            ->get();

        return response()->json([
            'tracks' => $tracks->map(fn ($t) => $t->toUserArray())->all(),
        ]);
    }

    /**
     * GET /api/v1/library/music/saved/{track} — one of my saved tracks.
     */
    public function showMusic(Request $request, LibraryMusic $track)
    {
        if ($track->user_id !== $request->user()->id) {
            return response()->json([
                'error' => 'not_found',
                'message' => 'No such track.',
            ], 404);
        }

        return response()->json(['track' => $track->toUserArray()]);
    }

    /**
     * POST /api/v1/library/music/saved — download a picked Openverse
     * track once and keep it for jobs. Body: the track as returned
     * by GET /library/music (audio_url + licence fields). The URL
     * is checked before fetching (https only, never a private /
     * loopback address) and the file is ffprobe-validated as audio
     * before anything is stored — a bad download is a 422, never a
     * saved track with no file behind it.
     */
    public function storeMusic(Request $request)
    {
        $validated = $request->validate([
            'audio_url' => ['required', 'string', 'max:1000'],
            'title' => ['required', 'string', 'max:500'],
            'creator' => ['sometimes', 'nullable', 'string', 'max:500'],
            'license' => ['required', 'string', 'max:50'],
            'license_url' => ['sometimes', 'nullable', 'string', 'max:500'],
            'duration_seconds' => ['sometimes', 'nullable', 'numeric', 'min:0'],
        ]);

        $url = trim($validated['audio_url']);
        if (! str_starts_with($url, 'https://')) {
            return response()->json([
                'error' => 'validation_error',
                'message' => 'The audio URL must be an https:// link.',
            ], 422);
        }
        if (! $this->urlIsPublic($url)) {
            return response()->json([
                'error' => 'validation_error',
                'message' => 'That audio URL does not point at a public file.',
            ], 422);
        }

        // Batch 21: a track the user already saved (same source URL)
        // is returned as-is — the Stock Library's "Use in a new
        // job" saves-then-opens, so a double click must not make a
        // second copy of the same file.
        $existing = LibraryMusic::query()
            ->where('user_id', $request->user()->id)
            ->where('source_url', $url)
            ->first();
        if ($existing !== null) {
            return response()->json(['track' => $existing->toUserArray()]);
        }

        $tmpPath = tempnam(sys_get_temp_dir(), 'clipper-music-');
        try {
            $response = Http::timeout(30)->sink($tmpPath)->get($url);
        } catch (\Throwable $e) {
            @unlink($tmpPath);

            return response()->json([
                'error' => 'download_failed',
                'message' => 'Could not download the track: '.$e->getMessage(),
            ], 422);
        }
        if (! $response->successful() || ! is_file($tmpPath)) {
            @unlink($tmpPath);

            return response()->json([
                'error' => 'download_failed',
                'message' => 'Could not download the track (HTTP '.$response->status().').',
            ], 422);
        }
        if (filesize($tmpPath) > self::MAX_MUSIC_BYTES) {
            @unlink($tmpPath);

            return response()->json([
                'error' => 'validation_error',
                'message' => 'That track is larger than 20 MB.',
            ], 422);
        }

        // ffprobe: the file must really be audio (same posture as
        // the music-bed upload in JobController).
        $probe = $this->probeAudio($tmpPath);
        if ($probe === false) {
            @unlink($tmpPath);

            return response()->json([
                'error' => 'validation_error',
                'message' => 'The downloaded file is not an audio file.',
            ], 422);
        }

        $extension = strtolower(pathinfo(parse_url($url, PHP_URL_PATH) ?? '', PATHINFO_EXTENSION));
        if (! in_array($extension, ['mp3', 'wav', 'm4a', 'ogg', 'flac'], true)) {
            $extension = 'mp3';
        }
        $relativePath = 'library_music/'.$request->user()->id.'/'.Str::uuid()->toString().'.'.$extension;
        Storage::disk('local')->put($relativePath, file_get_contents($tmpPath));
        @unlink($tmpPath);

        $track = LibraryMusic::create([
            'user_id' => $request->user()->id,
            'title' => $validated['title'],
            'creator' => $validated['creator'] ?? null,
            'license' => strtolower($validated['license']),
            'license_url' => $validated['license_url'] ?? null,
            'source_url' => $url,
            'local_path' => $relativePath,
            'file_size_bytes' => Storage::disk('local')->size($relativePath),
            'duration_seconds' => $validated['duration_seconds'] ?? null,
        ]);

        return response()->json(['track' => $track->toUserArray()], 201);
    }

    /**
     * DELETE /api/v1/library/music/saved/{track} — delete one of my
     * saved tracks (record + file). Another user's track is a 404.
     */
    public function destroyMusic(Request $request, LibraryMusic $track)
    {
        if ($track->user_id !== $request->user()->id) {
            return response()->json([
                'error' => 'not_found',
                'message' => 'No such track.',
            ], 404);
        }

        Storage::disk('local')->delete($track->local_path);
        $track->delete();

        return response()->json(['deleted' => true]);
    }

    /**
     * True when the URL's host does not resolve to a private,
     * loopback or link-local address. A host that cannot be
     * resolved at all is allowed through — the download then fails
     * honestly downstream. (DNS rebinding between this check and
     * the download is a known residual risk for a personal-use app;
     * the download is a single GET with no credentials attached.)
     */
    private function urlIsPublic(string $url): bool
    {
        $host = parse_url($url, PHP_URL_HOST);
        if (! is_string($host) || $host === '') {
            return false;
        }
        $lower = strtolower($host);
        if (in_array($lower, ['localhost', 'localhost.localdomain'], true)
            || str_ends_with($lower, '.localhost')
            || str_ends_with($lower, '.local')
            || str_ends_with($lower, '.internal')) {
            return false;
        }
        if (filter_var($host, FILTER_VALIDATE_IP)) {
            return filter_var($host, FILTER_VALIDATE_IP,
                FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE) !== false;
        }
        $ips = @gethostbynamel($host);
        if ($ips === false || $ips === []) {
            return true;
        }
        foreach ($ips as $ip) {
            if (filter_var($ip, FILTER_VALIDATE_IP,
                    FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE) === false) {
                return false;
            }
        }

        return true;
    }

    /**
     * Probe a file with ffprobe. True when it has an audio stream,
     * false when it is not audio, null when ffprobe is unavailable
     * (accepted — the worker validates it instead).
     */
    private function probeAudio(string $absolutePath): ?bool
    {
        $ffprobe = trim((string) shell_exec('command -v ffprobe'));
        if ($ffprobe === '') {
            return null;
        }
        $command = escapeshellcmd($ffprobe)
            .' -v error -show_streams -of json '
            .escapeshellarg($absolutePath);
        $output = shell_exec($command);
        if ($output === null || $output === '') {
            return false;
        }
        $data = json_decode($output, true);
        if (! is_array($data) || empty($data['streams'])) {
            return false;
        }
        foreach ($data['streams'] as $stream) {
            if (($stream['codec_type'] ?? null) === 'audio') {
                return true;
            }
        }

        return false;
    }
}
