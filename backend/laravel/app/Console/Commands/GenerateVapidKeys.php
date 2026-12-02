<?php

namespace App\Console\Commands;

use Illuminate\Console\Command;
use Minishlink\WebPush\VAPID;

/**
 * Web Push notifications (2026-12-02): generate the VAPID key pair
 * that identifies this server to the push services.
 *
 * The pair is printed ONCE for the operator to paste into the
 * environment (local .env, and Render → magician-clipper →
 * Environment for live). It is never written to a file, never
 * logged, never committed. Run it again any time to rotate — but
 * rotating invalidates every existing browser subscription, so
 * users would have to re-enable notifications in Settings.
 */
class GenerateVapidKeys extends Command
{
    protected $signature = 'push:vapid-keys';

    protected $description = 'Generate a VAPID key pair for Web Push notifications';

    public function handle(): int
    {
        $keys = VAPID::createVapidKeys();

        $this->line('');
        $this->line('VAPID key pair generated. Paste these into the environment');
        $this->line('(local backend/laravel/.env, and Render → magician-clipper →');
        $this->line('Environment for live). The PRIVATE key is a server secret —');
        $this->line('never commit it, never share it, never log it.');
        $this->line('');
        $this->line('VAPID_PUBLIC_KEY='.$keys['publicKey']);
        $this->line('VAPID_PRIVATE_KEY='.$keys['privateKey']);
        $this->line('VAPID_SUBJECT=https://magician-clipper-web.onrender.com');
        $this->line('');

        return self::SUCCESS;
    }
}
