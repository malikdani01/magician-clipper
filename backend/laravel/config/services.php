<?php

return [

    /*
    |--------------------------------------------------------------------------
    | Third Party Services
    |--------------------------------------------------------------------------
    |
    | Google sign-in (Batch 11): the OAuth client the "Continue with
    | Google" button uses. The keys come LATER from the user — until
    | they are set, GoogleAuthController::configured() is false and
    | the button shows the honest "not configured" message instead
    | of attempting a login.
    |
    */

    'google' => [
        'client_id' => env('GOOGLE_CLIENT_ID'),
        'client_secret' => env('GOOGLE_CLIENT_SECRET'),
        'redirect' => env('GOOGLE_REDIRECT_URI'),
    ],

    /*
    |----------------------------------------------------------------------
    | Web Push (VAPID) — Magician Clipper phone notifications
    | (2026-12-02). The key pair identifies this server to the push
    | services (Google FCM / Apple APNs / Mozilla). Generate one with
    | `php artisan push:vapid-keys` and paste it into the environment
    | (Render → Environment). The PRIVATE key is a server secret:
    | it is never committed, never logged, and never returned by any
    | API — only the public key is exposed, to a signed-in user, so
    | their browser can subscribe. Until all three values are set,
    | PushDispatcher is a silent no-op and the Settings toggle
    | honestly reports "not configured".
    */
    'vapid' => [
        'public_key' => env('VAPID_PUBLIC_KEY'),
        'private_key' => env('VAPID_PRIVATE_KEY'),
        'subject' => env('VAPID_SUBJECT'),
    ],

];
