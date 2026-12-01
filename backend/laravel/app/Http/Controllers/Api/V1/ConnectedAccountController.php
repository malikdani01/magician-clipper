<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\ConnectedAccount;
use App\Models\PlatformAppSetting;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

/**
 * Batch 26 (2026-12-01): Connected Accounts — TikTok / Instagram
 * via OAuth 2.0. Manual OAuth, same shape as GoogleAuthController
 * (no Socialite — Composer is not installed on this box).
 *
 * HONEST BY CONSTRUCTION: there are NO developer apps yet, so
 * until the user creates one and saves its Client ID + Client
 * Secret (PUT …/app-settings, encrypted, never returned), the
 * page shows "not configured" and Connect refuses with 422
 * app_not_configured — never a fake connected state, never a
 * crash. The flow is:
 *
 * GET /connected-accounts/{platform}/connect (authed) →
 *   { redirect_url } (or 422) → user authorises at the platform →
 * GET /connected-accounts/{platform}/callback?code=…&state=…
 *   (public — the platform calls it; the state token carries the
 *   user id) → code exchanged for a token, profile fetched, row
 *   created/updated → redirect to the frontend /accounts page
 *   with ?connected={platform} or ?error=<code>.
 *
 * Tokens are stored ENCRYPTED on the ConnectedAccount row and
 * never leave the server except to the platform's own API.
 */
class ConnectedAccountController extends Controller
{
    public const NOT_CONFIGURED_MESSAGE = 'The %s developer app is not configured yet — save its Client ID + Client Secret on this page first.';

    private const TIKTOK_AUTH_URL = 'https://www.tiktok.com/v2/auth/authorize/';
    private const TIKTOK_TOKEN_URL = 'https://open.tiktokapis.com/v2/oauth/token/';
    private const TIKTOK_USERINFO_URL = 'https://open.tiktokapis.com/v2/user/info/';

    private const INSTAGRAM_AUTH_URL = 'https://www.instagram.com/oauth/authorize';
    private const INSTAGRAM_TOKEN_URL = 'https://api.instagram.com/oauth/access_token';
    private const INSTAGRAM_LONG_LIVED_URL = 'https://graph.instagram.com/access_token';
    private const INSTAGRAM_ME_URL = 'https://graph.instagram.com/me';

    /**
     * GET /api/v1/connected-accounts — my accounts (both
     * platforms, connected or not) + each platform's app-settings
     * state, so the page renders one card per platform.
     */
    public function index(Request $request)
    {
        $userId = $request->user()->id;
        $accounts = ConnectedAccount::where('user_id', $userId)->get()
            ->keyBy('platform');
        $appSettings = PlatformAppSetting::where('user_id', $userId)->get()
            ->keyBy('platform');

        $platforms = [];
        foreach (ConnectedAccount::PLATFORMS as $platform) {
            $account = $accounts->get($platform);
            $appSetting = $appSettings->get($platform);
            $platforms[] = [
                'platform' => $platform,
                'platform_label' => ConnectedAccount::label($platform),
                'account' => $account?->toUserArray(),
                'app' => $appSetting?->toUserArray() ?? [
                    'platform' => $platform,
                    'platform_label' => ConnectedAccount::label($platform),
                    'has_client_id' => false,
                    'has_client_secret' => false,
                    'configured' => false,
                    'redirect_uri' => PlatformAppSetting::redirectUri($platform),
                    'updated_at' => null,
                ],
            ];
        }

        return response()->json(['platforms' => $platforms]);
    }

    /**
     * GET /api/v1/connected-accounts/{platform}/app-settings — the
     * saved-state flags + the redirect URI to allow-list. Never
     * the credentials.
     */
    public function showAppSettings(Request $request, string $platform)
    {
        if (! $this->validPlatform($platform)) {
            return $this->unknownPlatform($platform);
        }

        $setting = PlatformAppSetting::where('user_id', $request->user()->id)
            ->where('platform', $platform)
            ->first();

        return response()->json(['app' => $setting?->toUserArray() ?? [
            'platform' => $platform,
            'platform_label' => ConnectedAccount::label($platform),
            'has_client_id' => false,
            'has_client_secret' => false,
            'configured' => false,
            'redirect_uri' => PlatformAppSetting::redirectUri($platform),
            'updated_at' => null,
        ]]);
    }

    /**
     * PUT /api/v1/connected-accounts/{platform}/app-settings —
     * save the user's own developer-app credentials. A half sent
     * as an empty string is cleared; a half omitted is left as
     * saved; { "clear": true } removes the row entirely.
     */
    public function saveAppSettings(Request $request, string $platform)
    {
        if (! $this->validPlatform($platform)) {
            return $this->unknownPlatform($platform);
        }

        $validated = $request->validate([
            'client_id' => ['sometimes', 'nullable', 'string', 'max:255'],
            'client_secret' => ['sometimes', 'nullable', 'string', 'max:255'],
            'clear' => ['sometimes', 'boolean'],
        ]);

        $setting = PlatformAppSetting::firstOrNew([
            'user_id' => $request->user()->id,
            'platform' => $platform,
        ]);

        if (! empty($validated['clear'])) {
            $setting->delete();

            return response()->json(['app' => [
                'platform' => $platform,
                'platform_label' => ConnectedAccount::label($platform),
                'has_client_id' => false,
                'has_client_secret' => false,
                'configured' => false,
                'redirect_uri' => PlatformAppSetting::redirectUri($platform),
                'updated_at' => null,
            ]]);
        }

        foreach (['client_id', 'client_secret'] as $field) {
            if (array_key_exists($field, $validated)) {
                $setting->{$field} = $validated[$field] === '' || $validated[$field] === null
                    ? null
                    : $validated[$field];
            }
        }
        $setting->save();

        return response()->json(['app' => $setting->fresh()->toUserArray()]);
    }

    /**
     * GET /api/v1/connected-accounts/{platform}/connect — the URL
     * the frontend sends the user to. 422 app_not_configured when
     * the developer app is not saved yet. The state token is a
     * one-time CSRF token kept in the cache for 10 minutes and
     * carries the user id (the callback is unauthenticated — the
     * platform calls it).
     */
    public function connect(Request $request, string $platform)
    {
        if (! $this->validPlatform($platform)) {
            return $this->unknownPlatform($platform);
        }

        $setting = PlatformAppSetting::where('user_id', $request->user()->id)
            ->where('platform', $platform)
            ->first();
        if ($setting === null || ! $setting->isConfigured()) {
            return response()->json([
                'error' => 'app_not_configured',
                'message' => sprintf(self::NOT_CONFIGURED_MESSAGE, ConnectedAccount::label($platform)),
            ], 422);
        }

        $state = Str::random(32);
        Cache::put('connected_account_oauth_state:'.$state, [
            'user_id' => $request->user()->id,
            'platform' => $platform,
        ], now()->addMinutes(10));

        $redirectUri = PlatformAppSetting::redirectUri($platform);

        if ($platform === ConnectedAccount::PLATFORM_TIKTOK) {
            $url = self::TIKTOK_AUTH_URL.'?'.http_build_query([
                'client_key' => $setting->client_id,
                'scope' => 'user.info.basic,video.upload',
                'response_type' => 'code',
                'redirect_uri' => $redirectUri,
                'state' => $state,
            ]);
        } else {
            $url = self::INSTAGRAM_AUTH_URL.'?'.http_build_query([
                'client_id' => $setting->client_id,
                'scope' => 'instagram_business_basic,instagram_business_content_publish',
                'response_type' => 'code',
                'redirect_uri' => $redirectUri,
                'state' => $state,
            ]);
        }

        return response()->json(['redirect_url' => $url]);
    }

    /**
     * GET /api/v1/connected-accounts/{platform}/callback — the
     * platform returns here with ?code=…&state=…. Any failure
     * redirects to the frontend /accounts page with ?error=<code>
     * (the page shows a plain message; no internals leak into the
     * URL, and no token is ever in a URL).
     */
    public function callback(Request $request, string $platform)
    {
        $frontend = $this->frontendBase();

        if (! $this->validPlatform($platform)) {
            return redirect($frontend.'/accounts?error=unknown_platform');
        }

        $state = $request->query('state');
        $stored = is_string($state)
            ? Cache::pull('connected_account_oauth_state:'.$state)
            : null;
        if (! is_array($stored)
            || ($stored['user_id'] ?? null) === null
            || ($stored['platform'] ?? null) !== $platform
        ) {
            return redirect($frontend.'/accounts?error=invalid_state');
        }

        $code = $request->query('code');
        if (! is_string($code) || $code === '') {
            return redirect($frontend.'/accounts?error=missing_code');
        }

        $setting = PlatformAppSetting::where('user_id', $stored['user_id'])
            ->where('platform', $platform)
            ->first();
        if ($setting === null || ! $setting->isConfigured()) {
            return redirect($frontend.'/accounts?error=not_configured');
        }

        $exchange = $platform === ConnectedAccount::PLATFORM_TIKTOK
            ? $this->exchangeTikTok($setting, $code)
            : $this->exchangeInstagram($setting, $code);

        if ($exchange === null) {
            return redirect($frontend.'/accounts?error=token_exchange_failed');
        }

        ConnectedAccount::updateOrCreate(
            ['user_id' => $stored['user_id'], 'platform' => $platform],
            [
                'platform_user_id' => $exchange['platform_user_id'],
                'account_name' => $exchange['account_name'],
                'account_handle' => $exchange['account_handle'],
                'access_token' => $exchange['access_token'],
                'refresh_token' => $exchange['refresh_token'],
                'token_expires_at' => $exchange['token_expires_at'],
                'scopes' => $exchange['scopes'],
                'status' => ConnectedAccount::STATUS_CONNECTED,
                'last_error' => null,
                'connected_at' => now(),
            ],
        );

        return redirect($frontend.'/accounts?connected='.$platform);
    }

    /**
     * DELETE /api/v1/connected-accounts/{platform} — disconnect:
     * the row (and its tokens) is deleted. Scheduled posts that
     * pointed at the account keep their history but lose the
     * account (nullOnDelete) — Post now on them then refuses with
     * account_not_connected until a new account is picked.
     */
    public function disconnect(Request $request, string $platform)
    {
        if (! $this->validPlatform($platform)) {
            return $this->unknownPlatform($platform);
        }

        ConnectedAccount::where('user_id', $request->user()->id)
            ->where('platform', $platform)
            ->delete();

        return response()->json(['disconnected' => $platform]);
    }

    private function validPlatform(string $platform): bool
    {
        return in_array($platform, ConnectedAccount::PLATFORMS, true);
    }

    private function unknownPlatform(string $platform)
    {
        return response()->json([
            'error' => 'validation_error',
            'message' => "Unknown platform '{$platform}' — expected tiktok or instagram.",
        ], 422);
    }

    /** TikTok: code → token → user info. Null on any failure. */
    private function exchangeTikTok(PlatformAppSetting $setting, string $code): ?array
    {
        $token = Http::asForm()->post(self::TIKTOK_TOKEN_URL, [
            'client_key' => $setting->client_id,
            'client_secret' => $setting->client_secret,
            'code' => $code,
            'grant_type' => 'authorization_code',
            'redirect_uri' => PlatformAppSetting::redirectUri(ConnectedAccount::PLATFORM_TIKTOK),
        ]);
        $tokenBody = $token->json() ?? [];
        $accessToken = $tokenBody['access_token'] ?? null;
        if (! $token->successful() || ! is_string($accessToken) || $accessToken === '') {
            return null;
        }

        $profile = Http::withToken($accessToken)
            ->get(self::TIKTOK_USERINFO_URL, ['fields' => 'open_id,display_name,avatar_url']);
        $user = $profile->json('data.user') ?? [];
        $openId = $user['open_id'] ?? $tokenBody['open_id'] ?? null;
        if (! $profile->successful() || ! is_string($openId) || $openId === '') {
            return null;
        }

        return [
            'platform_user_id' => $openId,
            'account_name' => is_string($user['display_name'] ?? null) ? $user['display_name'] : null,
            'account_handle' => is_string($user['display_name'] ?? null) ? $user['display_name'] : null,
            'access_token' => $accessToken,
            'refresh_token' => is_string($tokenBody['refresh_token'] ?? null) ? $tokenBody['refresh_token'] : null,
            'token_expires_at' => isset($tokenBody['expires_in'])
                ? now()->addSeconds((int) $tokenBody['expires_in'])
                : null,
            'scopes' => is_string($tokenBody['scope'] ?? null)
                ? explode(',', (string) $tokenBody['scope'])
                : [],
        ];
    }

    /**
     * Instagram: code → short-lived token → long-lived token (60
     * days) → /me for the username. Null on any failure.
     */
    private function exchangeInstagram(PlatformAppSetting $setting, string $code): ?array
    {
        $token = Http::asForm()->post(self::INSTAGRAM_TOKEN_URL, [
            'client_id' => $setting->client_id,
            'client_secret' => $setting->client_secret,
            'grant_type' => 'authorization_code',
            'redirect_uri' => PlatformAppSetting::redirectUri(ConnectedAccount::PLATFORM_INSTAGRAM),
            'code' => $code,
        ]);
        $tokenBody = $token->json() ?? [];
        $shortToken = $tokenBody['access_token'] ?? null;
        $igUserId = $tokenBody['user_id'] ?? null;
        if (! $token->successful() || ! is_string($shortToken) || $shortToken === '' || $igUserId === null) {
            return null;
        }

        $longLived = Http::get(self::INSTAGRAM_LONG_LIVED_URL, [
            'grant_type' => 'ig_exchange_token',
            'client_secret' => $setting->client_secret,
            'access_token' => $shortToken,
        ]);
        $longBody = $longLived->json() ?? [];
        $accessToken = $longBody['access_token'] ?? $shortToken;
        $expiresIn = $longBody['expires_in'] ?? null;
        if (! is_string($accessToken) || $accessToken === '') {
            return null;
        }

        $me = Http::get(self::INSTAGRAM_ME_URL, [
            'fields' => 'id,username',
            'access_token' => $accessToken,
        ]);
        $meBody = $me->json() ?? [];
        $username = $meBody['username'] ?? null;
        if (! $me->successful() || ! is_string($username) || $username === '') {
            return null;
        }

        return [
            'platform_user_id' => (string) $igUserId,
            'account_name' => $username,
            'account_handle' => '@'.$username,
            'access_token' => $accessToken,
            'refresh_token' => null,
            'token_expires_at' => $expiresIn !== null
                ? now()->addSeconds((int) $expiresIn)
                : null,
            'scopes' => ['instagram_business_basic', 'instagram_business_content_publish'],
        ];
    }

    private function frontendBase(): string
    {
        $raw = (string) (env('FRONTEND_URL') ?? '');
        $first = trim(explode(',', $raw)[0] ?? '');

        return $first !== '' ? rtrim($first, '/') : rtrim((string) config('app.url'), '/');
    }
}
