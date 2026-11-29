<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Batch 20 (2026-11-29): guard the public API (/api/v1/public/*).
 *
 * The public API accepts ONLY scoped API keys created in Settings →
 * API Keys — never a session login token. A key is recognised by
 * its Sanctum token name ("public:<label>") and must carry the
 * ability the route requires (e.g. jobs:read). Login tokens are
 * created with the wildcard ability, so the name check is what
 * keeps them out — a session token gets 401 here even though it
 * works on the user panel endpoints.
 *
 * Usage: ->middleware('public.api:jobs:read')
 */
class EnsurePublicApiToken
{
    public const TOKEN_NAME_PREFIX = 'public:';

    public function handle(Request $request, Closure $next, string $ability): Response
    {
        $user = $request->user();
        $token = $user?->currentAccessToken();

        if ($user === null || $token === null) {
            return response()->json([
                'error' => 'unauthenticated',
                'message' => 'The public API needs an API key: create one in Settings → API Keys and send it as a Bearer token.',
            ], 401);
        }

        if (! str_starts_with((string) $token->name, self::TOKEN_NAME_PREFIX)) {
            return response()->json([
                'error' => 'unauthenticated',
                'message' => 'Session tokens cannot call the public API. Create a scoped API key in Settings → API Keys.',
            ], 401);
        }

        if (! $token->can($ability)) {
            return response()->json([
                'error' => 'insufficient_scope',
                'message' => "This API key does not have the '{$ability}' scope.",
            ], 403);
        }

        return $next($request);
    }
}
