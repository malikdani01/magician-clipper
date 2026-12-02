<?php

namespace App\Support;

use Smalot\PdfParser\Parser as PdfParser;

/**
 * Campaign brief file extraction (2026-12-02): read a campaign brief
 * out of an attached .pdf / .docx / .txt file so the user can attach
 * the brief instead of copy-pasting it into the wizard textarea.
 *
 * Server-side only, no system packages (must work on Render Free):
 *  - .txt  → read directly (UTF-8 / UTF-16 BOMs handled).
 *  - .pdf  → pure-PHP smalot/pdfparser (no poppler, no binary).
 *  - .docx → ZipArchive + word/document.xml (the Render image
 *    installs the PHP zip extension — see backend/laravel/Dockerfile).
 *
 * The old binary .doc format is NOT supported: Word's OLE container
 * needs a real parser, and the honest answer is to save as .docx or
 * .pdf. Extraction never invents text — an unreadable file fails
 * with the exact reason, and text over the brief's 5000-character
 * limit is truncated with truncated=true so the UI can say so.
 */
class CampaignBriefExtractor
{
    /** The campaign brief limit (JobSettingsRules: campaign_brief max:5000). */
    public const MAX_CHARS = 5000;

    /** Formats extract() accepts. 'doc' is deliberately absent. */
    public const SUPPORTED = ['pdf', 'docx', 'txt'];

    /**
     * Extract text from a file on disk.
     *
     * @return array{text: string, truncated: bool, format: string}
     *
     * @throws CampaignBriefExtractionException with an honest reason
     */
    public static function extract(string $path, string $extension): array
    {
        $extension = strtolower($extension);

        if ($extension === 'doc') {
            throw new CampaignBriefExtractionException(
                'Old .doc files are not supported — save the brief as .docx or .pdf and attach that instead.'
            );
        }

        if (! in_array($extension, self::SUPPORTED, true)) {
            throw new CampaignBriefExtractionException(
                'Only .pdf, .docx or .txt files can be read as a campaign brief.'
            );
        }

        if (! is_file($path) || ! is_readable($path)) {
            throw new CampaignBriefExtractionException('The uploaded file could not be read.');
        }

        $text = match ($extension) {
            'txt' => self::extractTxt($path),
            'pdf' => self::extractPdf($path),
            'docx' => self::extractDocx($path),
        };

        $text = self::normalize($text);

        if ($text === '') {
            throw new CampaignBriefExtractionException(
                'No readable text was found in this file — it may be scanned images, empty, or protected.'
            );
        }

        $truncated = mb_strlen($text) > self::MAX_CHARS;
        if ($truncated) {
            $text = mb_substr($text, 0, self::MAX_CHARS);
        }

        return ['text' => $text, 'truncated' => $truncated, 'format' => $extension];
    }

    /** Plain text: honour UTF-8 / UTF-16 BOMs, fall back to Windows-1252. */
    private static function extractTxt(string $path): string
    {
        $bytes = file_get_contents($path);
        if ($bytes === false) {
            throw new CampaignBriefExtractionException('The uploaded file could not be read.');
        }

        if (str_starts_with($bytes, "\xFF\xFE")) {
            return mb_convert_encoding(substr($bytes, 2), 'UTF-8', 'UTF-16LE');
        }
        if (str_starts_with($bytes, "\xFE\xFF")) {
            return mb_convert_encoding(substr($bytes, 2), 'UTF-8', 'UTF-16BE');
        }
        if (str_starts_with($bytes, "\xEF\xBB\xBF")) {
            return substr($bytes, 3);
        }
        if (mb_check_encoding($bytes, 'UTF-8')) {
            return $bytes;
        }

        return mb_convert_encoding($bytes, 'UTF-8', 'Windows-1252');
    }

    /** PDF: pure-PHP parser — no system binary, works on Render Free. */
    private static function extractPdf(string $path): string
    {
        try {
            $parser = new PdfParser();
            $document = $parser->parseFile($path);

            return $document->getText();
        } catch (\Throwable $e) {
            throw new CampaignBriefExtractionException(
                'Could not read this PDF: '.$e->getMessage()
            );
        }
    }

    /**
     * DOCX: a zip of XML. word/document.xml holds the paragraphs;
     * w:t runs are the text, w:tab / w:br are whitespace, each w:p
     * is one line. Anything that is not a real Word document (bad
     * zip, missing document.xml, broken XML) fails honestly.
     */
    private static function extractDocx(string $path): string
    {
        if (! class_exists(\ZipArchive::class)) {
            throw new CampaignBriefExtractionException(
                'DOCX files cannot be read on this server — the PHP zip extension is missing.'
            );
        }

        $zip = new \ZipArchive();
        if ($zip->open($path) !== true) {
            throw new CampaignBriefExtractionException(
                'This .docx file could not be opened — it may be corrupt or not a real Word document.'
            );
        }

        $xml = $zip->getFromName('word/document.xml');
        $zip->close();

        if ($xml === false) {
            throw new CampaignBriefExtractionException(
                'This .docx file has no document text (word/document.xml is missing).'
            );
        }

        $previous = libxml_use_internal_errors(true);
        try {
            $document = new \DOMDocument();
            if (! $document->loadXML($xml)) {
                throw new CampaignBriefExtractionException(
                    'This .docx file has a broken document (word/document.xml does not parse).'
                );
            }
        } finally {
            libxml_use_internal_errors($previous);
        }

        $lines = [];
        /** @var \DOMElement $paragraph */
        foreach ($document->getElementsByTagNameNS('http://schemas.openxmlformats.org/wordprocessingml/2006/main', 'p') as $paragraph) {
            $lines[] = self::paragraphText($paragraph);
        }

        // Namespace-free fallback: a document.xml that declares the
        // Word namespace under an unexpected prefix still parses —
        // getElementsByTagName('w:p') catches it.
        if ($lines === []) {
            /** @var \DOMElement $paragraph */
            foreach ($document->getElementsByTagName('w:p') as $paragraph) {
                $lines[] = self::paragraphText($paragraph);
            }
        }

        return implode("\n", $lines);
    }

    /** One w:p paragraph: its w:t runs, with tabs and breaks as whitespace. */
    private static function paragraphText(\DOMElement $paragraph): string
    {
        $text = '';
        $walk = function (\DOMNode $node) use (&$walk, &$text): void {
            if ($node instanceof \DOMElement) {
                $local = $node->localName ?? $node->nodeName;
                if ($local === 'tab') {
                    $text .= "\t";
                } elseif ($local === 'br') {
                    $text .= "\n";
                }
            }
            if ($node instanceof \DOMElement && ($node->localName ?? $node->nodeName) === 't') {
                $text .= $node->textContent;
            }
            foreach ($node->childNodes as $child) {
                $walk($child);
            }
        };
        $walk($paragraph);

        return $text;
    }

    /** Line endings to \n, collapse 3+ blank lines, strip control chars, trim. */
    private static function normalize(string $text): string
    {
        $text = str_replace(["\r\n", "\r"], "\n", $text);
        $text = (string) preg_replace('/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/u', '', $text);
        $text = (string) preg_replace("/\n{3,}/", "\n\n", $text);

        return trim($text);
    }
}
