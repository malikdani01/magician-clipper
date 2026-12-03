/**
 * Studio Editor — edit model (CapCut-style, from the video spec in
 * ~/workspace/studio-editor-video/editor-spec.md).
 *
 * A project edit is a list of video segments (the source video cut
 * into pieces), plus overlay tracks (text, stickers, picture-in-picture)
 * and a music track. Everything is plain JSON so Save Draft can persist
 * it in the browser; the media files themselves stay in memory (their
 * object URLs are held by the editor component, never in this model).
 */

export type RatioId = 'original' | '9:16' | '1:1' | '4:5' | '4:3'

export type EffectId =
  | 'none'
  | 'fade-in'
  | 'fade-out'
  | 'fade-in-out'
  | 'bw'
  | 'warm'
  | 'cool'
  | 'vivid'

export const EFFECTS: { id: EffectId; label: string }[] = [
  { id: 'none', label: 'None' },
  { id: 'fade-in', label: 'Fade in' },
  { id: 'fade-out', label: 'Fade out' },
  { id: 'fade-in-out', label: 'Fade in + out' },
  { id: 'bw', label: 'Black & white' },
  { id: 'warm', label: 'Warm' },
  { id: 'cool', label: 'Cool' },
  { id: 'vivid', label: 'Vivid' },
]

export const RATIOS: { id: RatioId; label: string }[] = [
  { id: 'original', label: 'Original' },
  { id: '9:16', label: '9:16' },
  { id: '1:1', label: '1:1' },
  { id: '4:5', label: '4:5' },
  { id: '4:3', label: '4:3' },
]

export const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2]

/** A slice of the source video. `speed` stretches its timeline length. */
export interface VideoSegment {
  id: string
  /** Seconds into the source video where this piece starts. */
  sourceStart: number
  /** Seconds into the source video where this piece ends. */
  sourceEnd: number
  speed: number
  /** 0 = muted, 1 = full volume. */
  volume: number
  rotate: 0 | 90 | 180 | 270
  flip: boolean
  effect: EffectId
}

export interface TextOverlay {
  id: string
  text: string
  /** Timeline seconds where the text appears. */
  start: number
  duration: number
  /** Centre position, 0..1 of the preview width/height. */
  x: number
  y: number
  /** Font size as a fraction of the preview height. */
  size: number
  color: string
  bold: boolean
}

export interface StickerOverlay {
  id: string
  glyph: string
  start: number
  duration: number
  x: number
  y: number
  /** 0.5..2, multiplies the base size. */
  scale: number
}

export interface PipOverlay {
  id: string
  start: number
  duration: number
  /** Top-left corner, 0..1 of the preview width/height. */
  x: number
  y: number
  /** Width, 0..1 of the preview width. */
  w: number
}

export interface MusicTrack {
  id: string
  name: string
  start: number
  duration: number
  /** Where in the audio file this block starts playing. */
  sourceOffset: number
  volume: number
}

export interface EditorEdit {
  version: 1
  segments: VideoSegment[]
  texts: TextOverlay[]
  stickers: StickerOverlay[]
  pips: PipOverlay[]
  music: MusicTrack[]
  ratio: RatioId
}

export function newId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

export function newSegment(sourceStart: number, sourceEnd: number): VideoSegment {
  return {
    id: newId(),
    sourceStart,
    sourceEnd,
    speed: 1,
    volume: 1,
    rotate: 0,
    flip: false,
    effect: 'none',
  }
}

export function blankEdit(sourceDuration: number): EditorEdit {
  return {
    version: 1,
    segments: [newSegment(0, sourceDuration)],
    texts: [],
    stickers: [],
    pips: [],
    music: [],
    ratio: 'original',
  }
}

/** Timeline length of one segment (speed stretches it). */
export function segmentTimelineLength(seg: VideoSegment): number {
  return (seg.sourceEnd - seg.sourceStart) / seg.speed
}

/** Total timeline length of the edit. */
export function editDuration(edit: EditorEdit): number {
  return edit.segments.reduce((sum, s) => sum + segmentTimelineLength(s), 0)
}

/** Timeline start of segment `index` (segments play in order). */
export function segmentTimelineStart(edit: EditorEdit, index: number): number {
  let t = 0
  for (let i = 0; i < index; i += 1) t += segmentTimelineLength(edit.segments[i])
  return t
}

/**
 * Which segment the playhead is over, and the source time inside it.
 * Returns null past the end.
 */
export function segmentAt(
  edit: EditorEdit,
  timelineSeconds: number,
): { index: number; segment: VideoSegment; sourceTime: number } | null {
  let t = 0
  for (let i = 0; i < edit.segments.length; i += 1) {
    const seg = edit.segments[i]
    const len = segmentTimelineLength(seg)
    if (timelineSeconds < t + len || i === edit.segments.length - 1) {
      return {
        index: i,
        segment: seg,
        sourceTime: seg.sourceStart + Math.max(0, timelineSeconds - t) * seg.speed,
      }
    }
    t += len
  }
  return null
}

/** CSS filter string for an effect (used on the preview <video>). */
export function effectFilter(effect: EffectId): string {
  switch (effect) {
    case 'bw':
      return 'grayscale(1)'
    case 'warm':
      return 'sepia(0.35) saturate(1.4)'
    case 'cool':
      return 'hue-rotate(18deg) saturate(1.2)'
    case 'vivid':
      return 'saturate(1.8) contrast(1.12)'
    default:
      return 'none'
  }
}

/** Canvas 2d filter string for an effect (same look as the preview). */
export function effectCanvasFilter(effect: EffectId): string {
  return effectFilter(effect)
}

/**
 * Output canvas size for an export. `quality` is the long edge in px.
 * Original keeps the source aspect, capped so the long edge is `quality`.
 */
export function outputSize(
  ratio: RatioId,
  quality: number,
  sourceWidth: number,
  sourceHeight: number,
): { width: number; height: number } {
  const ratioValue: Record<Exclude<RatioId, 'original'>, number> = {
    '9:16': 9 / 16,
    '1:1': 1,
    '4:5': 4 / 5,
    '4:3': 4 / 3,
  }
  if (ratio === 'original') {
    const scale = Math.min(1, quality / Math.max(sourceWidth, sourceHeight))
    return {
      width: Math.max(2, Math.round(sourceWidth * scale / 2) * 2),
      height: Math.max(2, Math.round(sourceHeight * scale / 2) * 2),
    }
  }
  const r = ratioValue[ratio]
  if (r >= 1) return { width: quality, height: Math.round(quality / r / 2) * 2 }
  return { width: Math.round(quality * r / 2) * 2, height: quality }
}

/** Draft persistence — browser localStorage, keyed by project id. */
export function draftKey(projectId: string): string {
  return `magician-clipper.editor-draft.${projectId}`
}

export function loadDraft(projectId: string): EditorEdit | null {
  try {
    const raw = window.localStorage.getItem(draftKey(projectId))
    if (!raw) return null
    const parsed = JSON.parse(raw) as EditorEdit
    if (parsed.version !== 1 || !Array.isArray(parsed.segments) || parsed.segments.length === 0) {
      return null
    }
    return parsed
  } catch {
    return null
  }
}

export function saveDraft(projectId: string, edit: EditorEdit): void {
  try {
    window.localStorage.setItem(draftKey(projectId), JSON.stringify(edit))
  } catch {
    // Storage full or unavailable — the edit still lives in state.
  }
}
