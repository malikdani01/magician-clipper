<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Support\CampaignBriefExtractionException;
use App\Support\CampaignBriefExtractor;
use Illuminate\Http\Request;

/**
 * Campaign brief file attach (2026-12-02).
 *
 * POST /api/v1/campaign-brief/extract — read the text of an attached
 * .pdf / .docx / .txt campaign brief and return it, so the wizard
 * can fill the Campaign informations textarea with it. The file
 * itself is never stored with the job — the textarea content is
 * what gets parsed and saved as settings.campaign_brief, exactly
 * as if the user had pasted it.
 *
 * Honest by design: an unreadable file, an unsupported format, or
 * an empty file fails with the exact reason (422) — never invented
 * text. Text over the brief's 5000-character limit is truncated
 * with truncated=true so the UI can say so.
 */
class CampaignBriefController extends Controller
{
    /** 10 MB — matches the wizard's attach limit. */
    private const MAX_FILE_BYTES = 10 * 1024 * 1024;

    /** POST /api/v1/campaign-brief/extract — extract a brief file's text. */
    public function extract(Request $request)
    {
        $request->validate([
            'file' => ['required', 'file'],
        ]);

        /** @var \Illuminate\Http\UploadedFile $file */
        $file = $request->file('file');

        if ($file->getSize() > self::MAX_FILE_BYTES) {
            return response()->json([
                'error' => 'validation_error',
                'message' => 'That file is larger than 10 MB.',
            ], 422);
        }

        $extension = strtolower($file->getClientOriginalExtension());
        if ($extension === '') {
            $extension = strtolower($file->extension());
        }

        if ($extension === 'doc') {
            return response()->json([
                'error' => 'unsupported_file',
                'message' => 'Old .doc files are not supported — save the brief as .docx or .pdf and attach that instead.',
            ], 422);
        }

        if (! in_array($extension, CampaignBriefExtractor::SUPPORTED, true)) {
            return response()->json([
                'error' => 'validation_error',
                'message' => 'Only .pdf, .docx or .txt files can be read as a campaign brief.',
            ], 422);
        }

        try {
            $result = CampaignBriefExtractor::extract($file->getRealPath(), $extension);
        } catch (CampaignBriefExtractionException $e) {
            return response()->json([
                'error' => 'extraction_failed',
                'message' => $e->getMessage(),
            ], 422);
        }

        return response()->json([
            'text' => $result['text'],
            'characters' => mb_strlen($result['text']),
            'truncated' => $result['truncated'],
            'format' => $result['format'],
            'filename' => $file->getClientOriginalName(),
        ]);
    }
}
