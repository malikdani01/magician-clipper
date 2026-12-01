<?php

namespace App\Support;

/**
 * Batch 25 (2026-12-01): best time to post.
 *
 * GENERAL guidance only — the windows below are the times creator
 * guides most often publish for each platform, expressed in the
 * user's timezone (Asia/Karachi). They are NOT measured from the
 * user's account: no platform analytics is connected (that needs
 * Connected Accounts, Batch 26), so personalised best times are
 * honestly reported as unavailable. The endpoint always returns
 * personalised:false with the reason, and the Schedule page shows
 * the same label next to the general windows.
 */
class BestTimeToPost
{
    public const TIMEZONE = 'Asia/Karachi';

    /**
     * General best-time windows per platform. Each window is a
     * (days, times) pair in PKT; 'note' is the one-line why.
     */
    public static function guidance(): array
    {
        return [
            [
                'platform' => 'tiktok',
                'label' => 'TikTok',
                'best_days' => ['Tuesday', 'Wednesday', 'Thursday'],
                'windows' => [
                    ['days' => 'Tuesday – Thursday', 'times' => '6:00 – 10:00 AM PKT', 'note' => 'Morning scroll before work and school.'],
                    ['days' => 'Tuesday – Thursday', 'times' => '7:00 – 11:00 PM PKT', 'note' => 'Peak evening scroll — the strongest window.'],
                    ['days' => 'Saturday – Sunday', 'times' => '11:00 AM – 1:00 PM PKT', 'note' => 'Weekend late-morning scroll.'],
                ],
                'note' => 'TikTok audiences scroll hardest on weekday evenings; early mornings catch the commute scroll.',
            ],
            [
                'platform' => 'instagram',
                'label' => 'Instagram',
                'best_days' => ['Wednesday', 'Friday'],
                'windows' => [
                    ['days' => 'Monday – Friday', 'times' => '11:00 AM – 1:00 PM PKT', 'note' => 'Lunch-break Reels scroll.'],
                    ['days' => 'Wednesday & Friday', 'times' => '7:00 – 9:00 PM PKT', 'note' => 'Evening Reels peak.'],
                    ['days' => 'Saturday', 'times' => '10:00 AM – 12:00 PM PKT', 'note' => 'Weekend morning scroll.'],
                ],
                'note' => 'Reels do best at lunch and in the evening; weekends are weaker than TikTok.',
            ],
            [
                'platform' => 'youtube_shorts',
                'label' => 'YouTube Shorts',
                'best_days' => ['Friday', 'Saturday', 'Sunday'],
                'windows' => [
                    ['days' => 'Friday – Sunday', 'times' => '12:00 – 3:00 PM PKT', 'note' => 'Afternoon Shorts browsing.'],
                    ['days' => 'Friday – Sunday', 'times' => '7:00 – 9:00 PM PKT', 'note' => 'Evening peak, strongest on weekends.'],
                    ['days' => 'Monday – Thursday', 'times' => '6:00 – 9:00 PM PKT', 'note' => 'Weekday evenings are the fallback window.'],
                ],
                'note' => 'Shorts skew to afternoons and weekends — the opposite shape to TikTok evenings.',
            ],
        ];
    }

    /** The endpoint payload: general guidance + the honest personalised flag. */
    public static function payload(): array
    {
        return [
            'platforms' => self::guidance(),
            'timezone' => self::TIMEZONE,
            'general_label' => 'General guidance for creators — not measured from your account.',
            'personalised' => false,
            'personalised_reason' => 'analytics_not_connected',
            'personalised_message' => 'Your own best times need your TikTok / Instagram analytics connected (Connected Accounts, Batch 26) — until then these general windows are the guide.',
        ];
    }
}
