/**
 * Studio Editor — transcript editor + filler-word removal (round 5,
 * items 31–32).
 *
 * Operates on whisper caption segments (editor-captions.ts): the
 * transcript is the flat word list, each word keyed by segment +
 * word index. Deleting words produces CUT RANGES (time ranges) —
 * `cutsFromTranscript` returns them; the UI applies split + delete on
 * the timeline (the model already has splitSegmentAt). Ranges closer
 * than 0.15 s are merged so a run of deleted words becomes one cut.
 * Filler detection covers um / uh / er / erm / hmm / ah / like /
 * "you know" (case-insensitive, word-boundary matched).
 */

import type { CaptionSegment } from './editor-captions'

export interface TranscriptWord {
  /** Stable key: `${segIndex}:${wordIndex}`. */
  key: string
  segIndex: number
  wordIndex: number
  text: string
  start: number
  end: number
}

export interface CutRange {
  start: number
  end: number
}

/** Flat word list across all caption segments, in time order. */
export function transcriptWords(segments: CaptionSegment[]): TranscriptWord[] {
  const words: TranscriptWord[] = []
  segments.forEach((seg, segIndex) => {
    ;(seg.words ?? []).forEach((w, wordIndex) => {
      words.push({
        key: `${segIndex}:${wordIndex}`,
        segIndex,
        wordIndex,
        text: w.text,
        start: w.start,
        end: w.end,
      })
    })
  })
  return words.sort((a, b) => a.start - b.start)
}

export const FILLER_WORDS = ['um', 'uh', 'er', 'erm', 'hmm', 'ah', 'like', 'you know']

function normaliseWord(text: string): string {
  return text.toLowerCase().replace(/[^a-z ]/g, '').trim()
}

/** True when the word is a filler (um/uh/er/like/"you know"/…). */
export function isFillerWord(text: string): boolean {
  return FILLER_WORDS.includes(normaliseWord(text))
}

/** Every filler word in the transcript, with its time. */
export function findFillerWords(segments: CaptionSegment[]): TranscriptWord[] {
  return transcriptWords(segments).filter((w) => isFillerWord(w.text))
}

/** Merge overlapping / near-adjacent ranges (gap < 0.15 s merges). */
export function mergeCutRanges(ranges: CutRange[]): CutRange[] {
  const sorted = [...ranges]
    .filter((r) => r.end > r.start)
    .sort((a, b) => a.start - b.start)
  const merged: CutRange[] = []
  for (const r of sorted) {
    const last = merged[merged.length - 1]
    if (last && r.start - last.end < 0.15) {
      last.end = Math.max(last.end, r.end)
    } else {
      merged.push({ start: Math.round(r.start * 100) / 100, end: Math.round(r.end * 100) / 100 })
    }
  }
  return merged
}

/**
 * Cut ranges for the given deleted word keys. A tiny 0.03 s pad is
 * added on each side so the cut does not clip the neighbouring word's
 * onset; ranges are merged and returned in time order.
 */
export function cutsFromTranscript(
  segments: CaptionSegment[],
  keysToDelete: string[] | Set<string>,
): CutRange[] {
  const keys = keysToDelete instanceof Set ? keysToDelete : new Set(keysToDelete)
  const words = transcriptWords(segments).filter((w) => keys.has(w.key))
  return mergeCutRanges(
    words.map((w) => ({
      start: Math.max(0, w.start - 0.03),
      end: w.end + 0.03,
    })),
  )
}

/** Cut ranges covering every filler word in the transcript (item 32). */
export function fillerCuts(segments: CaptionSegment[]): CutRange[] {
  return cutsFromTranscript(
    segments,
    findFillerWords(segments).map((w) => w.key),
  )
}

/**
 * The transcript with words removed (for the editor display after a
 * delete): segments whose words are all deleted drop out; the rest
 * keep their text re-joined from the surviving words.
 */
export function deleteWordsFromSegments(
  segments: CaptionSegment[],
  keysToDelete: string[] | Set<string>,
): CaptionSegment[] {
  const keys = keysToDelete instanceof Set ? keysToDelete : new Set(keysToDelete)
  const out: CaptionSegment[] = []
  segments.forEach((seg, segIndex) => {
    const kept = (seg.words ?? []).filter((_, wordIndex) => !keys.has(`${segIndex}:${wordIndex}`))
    if (kept.length === 0) return
    out.push({
      start: kept[0].start,
      end: kept[kept.length - 1].end,
      text: kept.map((w) => w.text).join(' '),
      words: kept,
    })
  })
  return out
}
