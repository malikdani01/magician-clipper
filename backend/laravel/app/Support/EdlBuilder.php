<?php

namespace App\Support;

use App\Models\ProcessingJob;
use InvalidArgumentException;

/**
 * Batch 20 (2026-11-29): export a job's clips as an edit timeline
 * for Premiere / DaVinci / Final Cut — CMX 3600 EDL (.edl) and
 * Final Cut Pro XML (.fcpxml).
 *
 * The timeline is the REAL selection: each event is one Ready clip,
 * its source in/out are the clip's actual start/end seconds in the
 * original long video, and the record in/out lay the clips
 * back-to-back in clip order. Nothing is invented: a clip with no
 * recorded window is skipped, and a job with no Ready clips is a
 * 422 (never an empty timeline).
 *
 * Timecode uses the source's real frame rate when the media asset
 * recorded one (MediaAsset.fps); otherwise 30 fps non-drop, and the
 * file header says which. The header also names the source file so
 * the NLE can relink by filename.
 */
class EdlBuilder
{
    public const DEFAULT_FPS = 30;

    /** Canvas size per aspect ratio (width x height). */
    private const DIMENSIONS = [
        '9:16' => [1080, 1920],
        '16:9' => [1920, 1080],
        '1:1' => [1080, 1080],
        '4:5' => [1080, 1350],
    ];

    /**
     * The frame rate the timecode is computed at: the probed source
     * fps when it is a sane whole number, otherwise 30.
     */
    public static function fpsForJob(ProcessingJob $job): int
    {
        $fps = $job->mediaAsset?->fps;
        if ($fps === null || $fps <= 0 || $fps > 240) {
            return self::DEFAULT_FPS;
        }
        $rounded = (int) round($fps);
        // 29.97 / 23.976 sources cannot be expressed in non-drop
        // integer timecode — fall back to 30 and say so in the file.
        if (abs($fps - $rounded) > 0.01) {
            return self::DEFAULT_FPS;
        }

        return $rounded;
    }

    /** True when the timecode uses the source's own frame rate. */
    public static function fpsIsReal(ProcessingJob $job): bool
    {
        $fps = $job->mediaAsset?->fps;

        return $fps !== null && self::fpsForJob($job) === (int) round($fps)
            && abs($fps - round($fps)) <= 0.01;
    }

    /** Ready clips with real windows, in timeline order. */
    private static function timelineClips(ProcessingJob $job): array
    {
        $clips = $job->clips()
            ->where('status', 'ready')
            ->whereNotNull('start_seconds')
            ->whereNotNull('end_seconds')
            ->orderBy('id')
            ->get()
            ->filter(fn ($clip) => (float) $clip->end_seconds > (float) $clip->start_seconds)
            ->values()
            ->all();

        if ($clips === []) {
            throw new InvalidArgumentException(
                'This job has no ready clips with recorded source windows yet — an edit timeline cannot be built.'
            );
        }

        return $clips;
    }

    /** Source file name for the reel / asset (never a server path). */
    public static function sourceName(ProcessingJob $job): string
    {
        $name = $job->mediaAsset?->original_filename
            ?? basename((string) ($job->source_path ?? ''));
        $name = trim($name);

        return $name !== '' ? $name : 'source.mp4';
    }

    /** CMX reel name: 8 chars max, uppercase alphanumerics. */
    private static function reelName(string $filename): string
    {
        $base = pathinfo($filename, PATHINFO_FILENAME);
        $clean = strtoupper((string) preg_replace('/[^A-Za-z0-9]/', '', $base));
        if ($clean === '') {
            return 'SOURCE';
        }

        return substr($clean, 0, 8);
    }

    /** Seconds -> HH:MM:SS:FF non-drop timecode at $fps. */
    public static function timecode(float $seconds, int $fps): string
    {
        $frames = (int) round(max(0, $seconds) * $fps);
        $ff = $frames % $fps;
        $totalSeconds = intdiv($frames, $fps);
        $ss = $totalSeconds % 60;
        $mm = intdiv($totalSeconds, 60) % 60;
        $hh = intdiv($totalSeconds, 3600);

        return sprintf('%02d:%02d:%02d:%02d', $hh, $mm, $ss, $ff);
    }

    /** Seconds -> frames/fps rational (FCPXML time values). */
    private static function framesValue(float $seconds, int $fps): string
    {
        return ((int) round(max(0, $seconds) * $fps)).'/'.$fps.'s';
    }

    private static function xmlEscape(string $value): string
    {
        return htmlspecialchars($value, ENT_QUOTES | ENT_XML1, 'UTF-8');
    }

    /** The job's auto chapters (Batch 21), normalised: each is
     * {start, end, title} in source seconds. A chapter with no
     * usable times or title is skipped, never invented. */
    public static function chapters(ProcessingJob $job): array
    {
        $chapters = $job->chapters;
        if (! is_array($chapters)) {
            return [];
        }
        $out = [];
        foreach ($chapters as $chapter) {
            if (! is_array($chapter)) {
                continue;
            }
            $start = $chapter['start'] ?? null;
            $end = $chapter['end'] ?? null;
            $title = trim((string) ($chapter['title'] ?? ''));
            if (! is_numeric($start) || ! is_numeric($end) || $title === ''
                || (float) $end <= (float) $start) {
                continue;
            }
            $out[] = [
                'start' => (float) $start,
                'end' => (float) $end,
                'title' => $title,
            ];
        }

        return $out;
    }

    /**
     * CMX 3600 EDL. One event per clip; source in/out are the clip's
     * real window in the long video, record in/out lay the clips
     * back-to-back from 00:00:00:00.
     */
    public static function buildEdl(ProcessingJob $job): string
    {
        $clips = self::timelineClips($job);
        $fps = self::fpsForJob($job);
        $source = self::sourceName($job);
        $reel = self::reelName($source);
        $fpsNote = self::fpsIsReal($job)
            ? "the source frame rate ({$fps} fps)"
            : "30 fps (the source frame rate was not recorded)";

        $lines = [];
        $lines[] = "TITLE: JOB {$job->id} — ".($job->project?->title ?? "Job {$job->id}");
        $lines[] = '* Magician Clipper — CMX 3600 EDL. Timecode is '.$fpsNote.',';
        $lines[] = '* non-drop frame. Re-conform in your NLE if your sequence';
        $lines[] = '* uses a different frame rate.';
        $lines[] = '* Source: '.$source.' (relink by filename).';
        $lines[] = 'FCM: NON-DROP FRAME';
        $lines[] = '';
        // Batch 21: auto chapters as comment lines (source timecode
        // + the title the transcript gave them). A chapter is only
        // ever listed, never an event — the timeline is the clips.
        foreach (self::chapters($job) as $chapter) {
            $lines[] = '* CHAPTER '.self::timecode((float) $chapter['start'], $fps)
                .' '.str_replace(["\r", "\n"], ' ', (string) $chapter['title']);
        }
        if (self::chapters($job) !== []) {
            $lines[] = '';
        }

        $recordCursor = 0.0;
        foreach ($clips as $index => $clip) {
            $start = (float) $clip->start_seconds;
            $end = (float) $clip->end_seconds;
            $duration = $clip->duration_seconds !== null
                ? (float) $clip->duration_seconds
                : $end - $start;
            $recIn = $recordCursor;
            $recOut = $recordCursor + $duration;
            $recordCursor = $recOut;

            $lines[] = sprintf(
                '%03d  %-8s V     C        %s %s %s %s',
                $index + 1,
                $reel,
                self::timecode($start, $fps),
                self::timecode($end, $fps),
                self::timecode($recIn, $fps),
                self::timecode($recOut, $fps)
            );
            $rendered = $clip->output_path !== null
                ? basename($clip->output_path)
                : 'not stored';
            $lines[] = '* FROM CLIP #'.$clip->id.' "'.str_replace('"', "'", (string) ($clip->title ?? '')).'" — rendered file: '.$rendered;
        }

        return implode("\n", $lines)."\n";
    }

    /**
     * Final Cut Pro XML (fcpxml 1.10). Same timeline as the EDL:
     * one asset-clip per Ready clip, start/duration from the real
     * source windows, laid back-to-back on the spine.
     */
    public static function buildFcpxml(ProcessingJob $job): string
    {
        $clips = self::timelineClips($job);
        $fps = self::fpsForJob($job);
        $source = self::sourceName($job);
        $aspect = $job->settings['aspect_ratio'] ?? '9:16';
        [$width, $height] = self::DIMENSIONS[$aspect] ?? self::DIMENSIONS['9:16'];

        // The asset duration is the recorded source duration when
        // known; otherwise the furthest clip end actually used.
        $assetDuration = $job->mediaAsset?->duration_seconds;
        if ($assetDuration === null) {
            $assetDuration = max(array_map(fn ($c) => (float) $c->end_seconds, $clips));
        }
        $totalDuration = array_sum(array_map(
            fn ($c) => $c->duration_seconds !== null ? (float) $c->duration_seconds : (float) $c->end_seconds - (float) $c->start_seconds,
            $clips
        ));

        $title = 'Job '.$job->id.' — '.($job->project?->title ?? "Job {$job->id}");
        $fpsNote = self::fpsIsReal($job)
            ? "the source frame rate ({$fps} fps)"
            : '30 fps (the source frame rate was not recorded)';

        $xml = [];
        $xml[] = '<?xml version="1.0" encoding="UTF-8"?>';
        $xml[] = '<!-- Magician Clipper — Final Cut Pro XML for Job #'.$job->id.'. Clip windows are the real';
        $xml[] = '     windows the Clipper selected in the source. Time values use '.$fpsNote.'.';
        $xml[] = '     Relink the asset by filename ('.self::xmlEscape($source).') in your NLE. -->';
        $xml[] = '<fcpxml version="1.10">';
        $xml[] = '  <resources>';
        $xml[] = '    <format id="r1" name="FFVideoFormat'.$height.'p'.$fps.'" frameDuration="1/'.$fps.'s" width="'.$width.'" height="'.$height.'"/>';
        $xml[] = '    <asset id="r2" name="'.self::xmlEscape($source).'" start="0s" duration="'.self::framesValue((float) $assetDuration, $fps).'" hasVideo="1" format="r1" audioSources="1" audioChannels="2" audioRate="48k">';
        $xml[] = '      <media-rep kind="original-media" src="'.self::xmlEscape($source).'"/>';
        $xml[] = '    </asset>';
        $xml[] = '  </resources>';
        $xml[] = '  <library>';
        $xml[] = '    <event name="'.self::xmlEscape($title).'">';
        $xml[] = '      <project name="'.self::xmlEscape($title).'">';
        $xml[] = '        <sequence format="r1" duration="'.self::framesValue($totalDuration, $fps).'" tcStart="0s" tcFormat="NDF" audioLayout="stereo" audioRate="48k">';
        $xml[] = '          <spine>';

        $offset = 0.0;
        $windows = [];
        foreach ($clips as $clip) {
            $start = (float) $clip->start_seconds;
            $end = (float) $clip->end_seconds;
            $duration = $clip->duration_seconds !== null
                ? (float) $clip->duration_seconds
                : $end - $start;
            $name = 'Clip #'.$clip->id.' — '.($clip->title ?? '');
            $xml[] = '            <asset-clip ref="r2" name="'.self::xmlEscape($name).'" offset="'.self::framesValue($offset, $fps).'" start="'.self::framesValue($start, $fps).'" duration="'.self::framesValue($duration, $fps).'"/>';
            $windows[] = ['start' => $start, 'end' => $end, 'offset' => $offset];
            $offset += $duration;
        }

        $xml[] = '          </spine>';
        // Batch 21: auto chapters as sequence markers. A chapter's
        // source time is mapped onto the sequence offset where that
        // chapter's content first appears in the rendered clips — the
        // chapter start, or the clip's start when the chapter began
        // before the clip but runs into it. A chapter with no content
        // in any clip (cut out of the selection) gets no marker —
        // a marker is never invented at a wrong spot.
        foreach (self::chapters($job) as $chapter) {
            $sequenceOffset = null;
            foreach ($windows as $window) {
                // The marker sits where the chapter's content first
                // appears in the sequence: the chapter start when it
                // falls inside a clip, or the clip's own start when
                // the chapter began before the clip but runs into it.
                // Either way it is a real moment of that chapter in
                // the sequence — never an invented position.
                if ($chapter['end'] > $window['start'] && $chapter['start'] < $window['end']) {
                    $sequenceOffset = $window['offset'] + max(0.0, $chapter['start'] - $window['start']);
                    break;
                }
            }
            if ($sequenceOffset === null) {
                continue;
            }
            $xml[] = '          <marker start="'.self::framesValue($sequenceOffset, $fps).'" duration="1/'.$fps.'s" value="'.self::xmlEscape($chapter['title']).'"/>';
        }
        $xml[] = '        </sequence>';
        $xml[] = '      </project>';
        $xml[] = '    </event>';
        $xml[] = '  </library>';
        $xml[] = '</fcpxml>';

        return implode("\n", $xml)."\n";
    }
}
