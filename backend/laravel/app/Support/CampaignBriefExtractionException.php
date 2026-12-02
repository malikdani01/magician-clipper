<?php

namespace App\Support;

/**
 * Thrown when a campaign brief file cannot be turned into text.
 * The message is the honest reason shown to the user — never a
 * made-up brief. See CampaignBriefExtractor.
 */
class CampaignBriefExtractionException extends \Exception
{
    //
}
