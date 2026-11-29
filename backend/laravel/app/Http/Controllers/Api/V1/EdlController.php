<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\ProcessingJob;
use App\Support\EdlBuilder;
use Illuminate\Http\Request;
use InvalidArgumentException;

/**
 * Batch 20 (2026-11-29): export a job's clips as an edit timeline
 * for Premiere / DaVinci / Final Cut.
 *
 * GET /api/v1/jobs/{job}/edl?format=edl (CMX 3600, default) or
 * ?format=fcpxml (Final Cut Pro XML). The timeline is built from
 * the clips' REAL source windows — a job with no Ready clips yet
 * is a 422, never an empty file. The same endpoint serves the
 * public API (scoped key, jobs:read) under /public/jobs/{job}/edl.
 */
class EdlController extends Controller
{
    public function export(Request $request, ProcessingJob $job)
    {
        $this->authorize('view', $job->project);

        $format = $request->query('format', 'edl');
        if (! in_array($format, ['edl', 'fcpxml'], true)) {
            return response()->json([
                'error' => 'validation_error',
                'message' => "Unknown format '{$format}' — use edl or fcpxml.",
            ], 422);
        }

        try {
            $content = $format === 'fcpxml'
                ? EdlBuilder::buildFcpxml($job)
                : EdlBuilder::buildEdl($job);
        } catch (InvalidArgumentException $e) {
            return response()->json([
                'error' => 'no_clips',
                'message' => $e->getMessage(),
            ], 422);
        }

        $extension = $format === 'fcpxml' ? 'fcpxml' : 'edl';
        $mime = $format === 'fcpxml' ? 'application/xml' : 'text/plain';

        return response($content, 200, [
            'Content-Type' => $mime,
            'Content-Disposition' => 'attachment; filename="job-'.$job->id.'-timeline.'.$extension.'"',
        ]);
    }
}
