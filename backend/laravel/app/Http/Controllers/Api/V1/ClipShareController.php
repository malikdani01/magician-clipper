<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\Clip;
use App\Models\ClipShareLink;
use App\Support\MediaStorage;
use App\Support\PlatformSettings;
use Illuminate\Http\Request;

/**
 * Shareable clip links (Batch 24).
 *
 * A signed, expiring public link to ONE clip — view or download
 * without login. The token is `v1.{clip_id}.{exp_unix}.{hmac}`,
 * HMAC-SHA256 over "clip-share|{clip_id}|{exp}" keyed by APP_KEY.
 * The token itself is never stored (only its SHA-256 hash), so a
 * database read alone cannot mint a link, and revocation is a
 * timestamp on the row.
 *
 * - Create/list/revoke: signed-in owner (or admin for revoke).
 *   The full URL is returned ONLY at creation — like an API key,
 *   it is shown once; lose it and you create a new link.
 * - Serve (public): unknown/tampered token -> 404; expired or
 *   revoked -> 410 (gone, never a login redirect); missing clip
 *   file -> 404 with an honest message. The link serves exactly
 *   the one clip in the token — nothing else is reachable through
 *   it.
 */
class ClipShareController extends Controller
{
    /** The disk a clip's files live on (same rule as ClipController). */
    private function diskFor(Clip $clip)
    {
        return MediaStorage::disk($clip->disk ?? MediaStorage::DISK_LOCAL, $clip->job?->user);
    }

    /** Mint a signed token for one clip expiring in $days days. */
    public static function mintToken(Clip $clip, int $days): array
    {
        $expiresAt = now()->addDays($days);

        return [self::mintTokenForExpiry($clip, $expiresAt), $expiresAt];
    }

    /**
     * Mint the token for one clip at an exact expiry. The token is
     * a pure function of (clip, expiry, APP_KEY) — so a stored
     * share-link row's plaintext token can be reconstructed from
     * its expires_at without ever storing the token itself (Batch
     * 26 uses this to reuse a still-valid link instead of minting
     * a second row for the same clip + expiry, which would collide
     * on the token_hash unique index).
     */
    public static function mintTokenForExpiry(Clip $clip, \DateTimeInterface $expiresAt): string
    {
        $exp = $expiresAt->getTimestamp();
        $signature = hash_hmac(
            'sha256',
            "clip-share|{$clip->id}|{$exp}",
            (string) config('app.key')
        );

        return "v1.{$clip->id}.{$exp}.{$signature}";
    }

    /** Verify a token's shape + signature. Null when tampered/unknown. */
    public static function verifyToken(string $token): ?array
    {
        $parts = explode('.', $token);
        if (count($parts) !== 4 || $parts[0] !== 'v1') {
            return null;
        }

        [, $clipId, $exp, $signature] = $parts;
        if (! ctype_digit((string) $clipId) || ! ctype_digit((string) $exp)) {
            return null;
        }

        $expected = hash_hmac(
            'sha256',
            "clip-share|{$clipId}|{$exp}",
            (string) config('app.key')
        );

        if (! hash_equals($expected, $signature)) {
            return null;
        }

        return ['clip_id' => (int) $clipId, 'expires_at' => (int) $exp];
    }

    /**
     * POST /api/v1/clips/{clip}/share-links — create a link.
     * Only for a ready clip whose file still exists; a link to a
     * clip with no file would 404 on first use, so creation refuses
     * honestly instead (422 clip_not_ready / clip_file_missing).
     */
    public function store(Request $request, Clip $clip)
    {
        if (! $request->user()->can('view', $clip->project)) {
            return response()->json([
                'error' => 'not_found',
                'message' => 'This clip could not be found.',
            ], 404);
        }

        $validated = $request->validate([
            'expires_in_days' => ['sometimes', 'nullable', 'integer', 'min:1', 'max:30'],
        ]);

        if ($clip->status !== 'ready') {
            return response()->json([
                'error' => 'clip_not_ready',
                'message' => 'Share links can only be created for a ready clip.',
            ], 422);
        }

        if ($clip->output_path === null || ! $this->diskFor($clip)->exists($clip->output_path)) {
            return response()->json([
                'error' => 'clip_file_missing',
                'message' => 'This clip has no rendered file to share (it was removed when the server restarted).',
            ], 422);
        }

        $days = $validated['expires_in_days']
            ?? PlatformSettings::worker('share_link_default_expiry_days');

        [$token, $expiresAt] = self::mintToken($clip, (int) $days);

        $link = ClipShareLink::create([
            'clip_id' => $clip->id,
            'token_hash' => hash('sha256', $token),
            'expires_at' => $expiresAt,
            'created_by' => $request->user()->id,
        ]);

        return response()->json([
            'share_link' => array_merge($link->toPublicArray(), [
                'url' => url("/api/v1/s/{$token}"),
            ]),
        ], 201);
    }

    /** GET /api/v1/clips/{clip}/share-links — the clip's links (no URLs: shown once, at creation). */
    public function index(Request $request, Clip $clip)
    {
        if (! $request->user()->can('view', $clip->project)) {
            return response()->json([
                'error' => 'not_found',
                'message' => 'This clip could not be found.',
            ], 404);
        }

        return response()->json([
            'share_links' => $clip->shareLinks()->latest()->get()
                ->map(fn (ClipShareLink $link) => $link->toPublicArray())->all(),
        ]);
    }

    /**
     * DELETE /api/v1/clips/{clip}/share-links/{link} — revoke.
     * The row stays (so the token keeps answering 410, not 404)
     * and the owner or an admin may revoke it.
     */
    public function destroy(Request $request, Clip $clip, ClipShareLink $link)
    {
        if ($link->clip_id !== $clip->id) {
            return response()->json([
                'error' => 'not_found',
                'message' => 'This share link could not be found.',
            ], 404);
        }

        $user = $request->user();
        if (! $user->isAdmin() && ! $user->can('view', $clip->project)) {
            return response()->json([
                'error' => 'not_found',
                'message' => 'This share link could not be found.',
            ], 404);
        }

        if ($link->revoked_at === null) {
            $link->update(['revoked_at' => now()]);
        }

        return response()->json(['share_link' => $link->fresh()->toPublicArray()]);
    }

    /**
     * GET /api/v1/s/{token} — serve the one clip in the token, no
     * login. Unknown/tampered token -> 404; expired or revoked ->
     * 410 (gone); missing file -> 404 with an honest message.
     * `?download=1` forces a download; otherwise the file streams
     * inline so the browser's own player plays it.
     */
    public function serve(Request $request, string $token)
    {
        $verified = self::verifyToken($token);
        if ($verified === null) {
            return response()->json([
                'error' => 'not_found',
                'message' => 'This share link could not be found.',
            ], 404);
        }

        if ($verified['expires_at'] < now()->timestamp) {
            return response()->json([
                'error' => 'gone',
                'message' => 'This share link has expired.',
            ], 410);
        }

        $link = ClipShareLink::where('token_hash', hash('sha256', $token))->first();
        if ($link === null || $link->clip_id !== $verified['clip_id']) {
            return response()->json([
                'error' => 'not_found',
                'message' => 'This share link could not be found.',
            ], 404);
        }

        if ($link->isRevoked()) {
            return response()->json([
                'error' => 'gone',
                'message' => 'This share link was revoked.',
            ], 410);
        }

        if ($link->isExpired()) {
            return response()->json([
                'error' => 'gone',
                'message' => 'This share link has expired.',
            ], 410);
        }

        $clip = $link->clip;
        if ($clip === null) {
            return response()->json([
                'error' => 'not_found',
                'message' => 'This share link could not be found.',
            ], 404);
        }

        if ($clip->output_path === null || ! $this->diskFor($clip)->exists($clip->output_path)) {
            return response()->json([
                'error' => 'not_found',
                'message' => 'This clip was rendered, but its file was removed when the server restarted.',
            ], 404);
        }

        $filename = basename($clip->output_path);
        $disposition = $request->boolean('download') ? 'attachment' : 'inline';

        return $this->diskFor($clip)->response($clip->output_path, $filename, [], $disposition);
    }
}
