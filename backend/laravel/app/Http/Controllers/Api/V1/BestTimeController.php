<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Support\BestTimeToPost;
use Illuminate\Http\Request;

/**
 * Batch 25 (2026-12-01): best time to post.
 *
 * GET /api/v1/best-time-to-post — general per-platform best-time
 * windows (labelled general) + the honest personalised flag
 * (false until analytics is connected, Batch 26).
 */
class BestTimeController extends Controller
{
    public function index(Request $request)
    {
        return response()->json(BestTimeToPost::payload());
    }
}
