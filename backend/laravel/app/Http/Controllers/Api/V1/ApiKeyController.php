<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use Illuminate\Http\Request;

/**
 * Batch 20 (2026-11-29): API key management (Settings → API Keys).
 *
 * Keys are Laravel Sanctum personal access tokens with explicit
 * scopes — the same mechanism as the login token, but a key is
 * recognised by its "public:<label>" name and can only call the
 * public API (/api/v1/public/*) with the scopes it was given.
 *
 * - The plaintext key is returned EXACTLY ONCE, in the create
 *   response. Sanctum stores only a hash; there is no way to show
 *   it again, and it is never logged.
 * - List never contains a key value. Revoke deletes the token row;
 *   the key stops working immediately.
 * - Login tokens (named "api") are never listed or revoked here.
 */
class ApiKeyController extends Controller
{
    /** Scopes a key can be given. Keep in sync with the docs block. */
    public const SCOPES = ['projects:read', 'jobs:read', 'jobs:create', 'clips:read'];

    public const TOKEN_NAME_PREFIX = 'public:';

    private function publicTokens(Request $request)
    {
        return $request->user()->tokens()
            ->where('name', 'like', self::TOKEN_NAME_PREFIX.'%')
            ->orderByDesc('id');
    }

    private function presentToken($token): array
    {
        return [
            'id' => $token->id,
            // The label without the "public:" prefix.
            'name' => (string) preg_replace(
                '/^'.preg_quote(self::TOKEN_NAME_PREFIX, '/').'/',
                '',
                (string) $token->name
            ),
            'scopes' => $token->abilities ?? [],
            'last_used_at' => $token->last_used_at,
            'created_at' => $token->created_at,
        ];
    }

    /** GET /api/v1/api-keys — my keys (never their values). */
    public function index(Request $request)
    {
        $tokens = $this->publicTokens($request)->get()->map(
            fn ($token) => $this->presentToken($token)
        )->all();

        return response()->json(['api_keys' => $tokens]);
    }

    /** POST /api/v1/api-keys — create a key; plaintext returned once. */
    public function store(Request $request)
    {
        $validated = $request->validate([
            'name' => ['required', 'string', 'max:60'],
            'scopes' => ['required', 'array', 'min:1'],
            'scopes.*' => ['string', 'in:'.implode(',', self::SCOPES)],
        ]);

        $label = trim($validated['name']);
        $token = $request->user()->createToken(
            self::TOKEN_NAME_PREFIX.$label,
            $validated['scopes']
        );

        return response()->json([
            'api_key' => $this->presentToken($token->accessToken),
            // Shown exactly once — store it now; it cannot be
            // retrieved again.
            'plain_text_token' => $token->plainTextToken,
            'message' => 'Copy the key now — it will not be shown again.',
        ], 201);
    }

    /** DELETE /api/v1/api-keys/{id} — revoke now. */
    public function destroy(Request $request, int $id)
    {
        $token = $this->publicTokens($request)->where('id', $id)->first();
        if ($token === null) {
            return response()->json([
                'error' => 'not_found',
                'message' => 'No such API key.',
            ], 404);
        }

        $token->delete();

        return response()->json(['revoked' => true]);
    }
}
