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

/** Temporal effects only (fades + motion). Looks live in FilterId. */
export type EffectId =
  | 'none'
  | 'fade-in'
  | 'fade-out'
  | 'fade-in-out'
  | 'zoom-in'
  | 'shake'
  | 'glitch'

export const EFFECTS: { id: EffectId; label: string }[] = [
  { id: 'none', label: 'None' },
  { id: 'fade-in', label: 'Fade in' },
  { id: 'fade-out', label: 'Fade out' },
  { id: 'fade-in-out', label: 'Fade in + out' },
  { id: 'zoom-in', label: 'Zoom in' },
  { id: 'shake', label: 'Shake' },
  { id: 'glitch', label: 'Glitch' },
]

/** Colour looks, separate from temporal effects. */
export type FilterId =
  | 'none' | 'bw' | 'sepia' | 'vintage' | 'vivid' | 'cool'
  | 'warm' | 'fade' | 'noir' | 'blur' | 'dramatic' | 'golden'

export const FILTERS: { id: FilterId; label: string }[] = [
  { id: 'none', label: 'None' },
  { id: 'bw', label: 'Black & white' },
  { id: 'sepia', label: 'Sepia' },
  { id: 'vintage', label: 'Vintage' },
  { id: 'vivid', label: 'Vivid' },
  { id: 'cool', label: 'Cool' },
  { id: 'warm', label: 'Warm' },
  { id: 'fade', label: 'Fade' },
  { id: 'noir', label: 'Noir' },
  { id: 'blur', label: 'Blur' },
  { id: 'dramatic', label: 'Dramatic' },
  { id: 'golden', label: 'Golden' },
]

/** Canvas 2d / CSS filter string for a look. */
export function filterCanvasFilter(filter: FilterId): string {
  switch (filter) {
    case 'bw':
      return 'grayscale(1) contrast(1.1)'
    case 'sepia':
      return 'sepia(0.8)'
    case 'vintage':
      return 'sepia(0.5) contrast(0.9) brightness(1.05) saturate(0.7)'
    case 'vivid':
      return 'saturate(1.8) contrast(1.12)'
    case 'cool':
      return 'hue-rotate(18deg) saturate(1.2) brightness(1.02)'
    case 'warm':
      return 'sepia(0.35) saturate(1.4)'
    case 'fade':
      return 'brightness(1.08) contrast(0.85) saturate(0.8)'
    case 'noir':
      return 'grayscale(1) contrast(1.4) brightness(0.9)'
    case 'blur':
      return 'blur(3px) saturate(1.1)'
    case 'dramatic':
      return 'contrast(1.35) saturate(1.3) brightness(0.95)'
    case 'golden':
      return 'sepia(0.5) saturate(1.6) hue-rotate(-10deg) brightness(1.05)'
    case 'none':
    default:
      return 'none'
  }
}

export const RATIOS: { id: RatioId; label: string }[] = [
  { id: 'original', label: 'Original' },
  { id: '9:16', label: '9:16' },
  { id: '1:1', label: '1:1' },
  { id: '4:5', label: '4:5' },
  { id: '4:3', label: '4:3' },
]

export const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2]

/** Transitions live on the INCOMING segment and consume time inside it. */
export type TransitionType = 'none' | 'fade' | 'dissolve' | 'slide' | 'zoom'

export interface Transition {
  type: TransitionType
  /** 0.2..1.0, default 0.5 */
  duration: number
}

export const TRANSITIONS: { id: TransitionType; label: string }[] = [
  { id: 'none', label: 'None' },
  { id: 'fade', label: 'Fade' },
  { id: 'dissolve', label: 'Dissolve' },
  { id: 'slide', label: 'Slide' },
  { id: 'zoom', label: 'Zoom' },
]

export interface FrameTransition {
  type: TransitionType
  /** 0..1 progress through the transition */
  progress: number
  /** Snapshot of the previous segment's last frame, for dissolve/slide */
  prevFrame: HTMLCanvasElement | null
}

/**
 * Snapshot the video's current frame to an offscreen canvas at the
 * video's native size; null when the video is not ready.
 */
export function captureVideoFrame(video: HTMLVideoElement): HTMLCanvasElement | null {
  if (video.readyState < 2 || video.videoWidth <= 0 || video.videoHeight <= 0) return null
  const canvas = document.createElement('canvas')
  canvas.width = video.videoWidth
  canvas.height = video.videoHeight
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
  return canvas
}

/** Speed curve applied on top of the segment's base `speed`. */
export type SpeedCurve = 'constant' | 'ramp-in' | 'ramp-out' | 'slow-mo'

export const SPEED_CURVES: { id: SpeedCurve; label: string }[] = [
  { id: 'constant', label: 'Constant' },
  { id: 'ramp-in', label: 'Ramp in' },
  { id: 'ramp-out', label: 'Ramp out' },
  { id: 'slow-mo', label: 'Slow-mo' },
]

export type TextAnimation = 'none' | 'fade' | 'pop' | 'slide' | 'typewriter'

export const TEXT_ANIMATIONS: { id: TextAnimation; label: string }[] = [
  { id: 'none', label: 'None' },
  { id: 'fade', label: 'Fade' },
  { id: 'pop', label: 'Pop' },
  { id: 'slide', label: 'Slide' },
  { id: 'typewriter', label: 'Typewriter' },
]

export type TextStyle = 'plain' | 'bar' | 'outline' | 'highlight'

export const TEXT_STYLES: { id: TextStyle; label: string }[] = [
  { id: 'plain', label: 'Plain' },
  { id: 'bar', label: 'Bar' },
  { id: 'outline', label: 'Outline' },
  { id: 'highlight', label: 'Highlight' },
]

export type BlendMode = 'normal' | 'screen' | 'multiply' | 'overlay' | 'lighten'

export const BLEND_MODES: { id: BlendMode; label: string }[] = [
  { id: 'normal', label: 'Normal' },
  { id: 'screen', label: 'Screen' },
  { id: 'multiply', label: 'Multiply' },
  { id: 'overlay', label: 'Overlay' },
  { id: 'lighten', label: 'Lighten' },
]

/** Canvas composite operation for a blend mode ('normal' -> 'source-over'). */
export function blendComposite(blend: BlendMode): GlobalCompositeOperation {
  return blend === 'normal' ? 'source-over' : blend
}

export interface OverlayKeyframe {
  /** 0..1 of the overlay's own duration */
  t: number
  x: number
  y: number
  scale: number
  opacity: number
}

export interface TextVisualState {
  x: number
  y: number
  scale: number
  opacity: number
  /** Visible text (typewriter slices it) */
  text: string
  /** 0..1, includes fade animation + keyframe opacity */
  alpha: number
}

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
  /** Temporal effect only (fades + motion). */
  effect: EffectId
  /** Colour look. */
  filter: FilterId
  /** Transition into this segment (from the previous one). */
  transition: Transition
  speedCurve: SpeedCurve
  /** > 0 means a freeze segment: hold sourceStart for this many seconds. */
  freezeSeconds: number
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
  animation: TextAnimation
  style: TextStyle
  blend: BlendMode
  keyframes: OverlayKeyframe[]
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
  /** 0.2..1, default 1 */
  opacity: number
  blend: BlendMode
  keyframes: OverlayKeyframe[]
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
  /** 0.2..1, default 1 */
  opacity: number
  blend: BlendMode
}

export type MusicKind = 'music' | 'detached' | 'voiceover'

export interface MusicTrack {
  id: string
  name: string
  start: number
  duration: number
  /** Where in the audio file this block starts playing. */
  sourceOffset: number
  volume: number
  kind: MusicKind
  /** Seconds, default 0 */
  fadeIn: number
  /** Seconds, default 0 */
  fadeOut: number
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
    filter: 'none',
    transition: { type: 'none', duration: 0.5 },
    speedCurve: 'constant',
    freezeSeconds: 0,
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

export function isFrozenSegment(seg: VideoSegment): boolean {
  return (seg.freezeSeconds ?? 0) > 0
}

/** Average effective speed over the segment (frozen segments are 0). */
export function segmentAverageSpeed(seg: VideoSegment): number {
  if (isFrozenSegment(seg)) return 0
  switch (seg.speedCurve ?? 'constant') {
    case 'ramp-in':
    case 'ramp-out':
      return seg.speed * 0.75
    case 'slow-mo':
      return seg.speed * 0.5
    case 'constant':
    default:
      return seg.speed
  }
}

/** Effective speed at a timeline position inside the segment. */
export function segmentSpeedAt(seg: VideoSegment, posInSegSeconds: number): number {
  if (isFrozenSegment(seg)) return 0
  const len = segmentTimelineLength(seg)
  if (len <= 0) return seg.speed
  const pos = Math.max(0, Math.min(len, posInSegSeconds))
  switch (seg.speedCurve ?? 'constant') {
    case 'ramp-in':
      return seg.speed * (0.5 + 0.5 * (pos / len))
    case 'ramp-out':
      return seg.speed * (1 - 0.5 * (pos / len))
    case 'slow-mo':
      return seg.speed * 0.5
    case 'constant':
    default:
      return seg.speed
  }
}

/** Source time at a timeline position inside the segment. */
export function segmentSourceAt(seg: VideoSegment, posInSegSeconds: number): number {
  if (isFrozenSegment(seg)) return seg.sourceStart
  const len = segmentTimelineLength(seg)
  if (len <= 0) return seg.sourceStart
  const pos = Math.max(0, Math.min(len, posInSegSeconds))
  switch (seg.speedCurve ?? 'constant') {
    case 'ramp-in':
      return seg.sourceStart + seg.speed * (0.5 * pos + (pos * pos) / (4 * len))
    case 'ramp-out':
      return seg.sourceStart + seg.speed * (pos - (pos * pos) / (4 * len))
    case 'slow-mo':
      return seg.sourceStart + pos * seg.speed * 0.5
    case 'constant':
    default:
      return seg.sourceStart + pos * seg.speed
  }
}

/**
 * Inverse of segmentSourceAt: timeline position inside the segment for
 * a source offset from sourceStart, clamped to [0, len].
 */
export function segmentPosFromSource(seg: VideoSegment, sourceOffsetSeconds: number): number {
  if (isFrozenSegment(seg)) return 0
  const len = segmentTimelineLength(seg)
  if (len <= 0 || seg.speed <= 0) return 0
  const offset = Math.max(0, sourceOffsetSeconds)
  switch (seg.speedCurve ?? 'constant') {
    case 'ramp-in':
      return Math.max(0, Math.min(len, 2 * len * (-0.5 + Math.sqrt(0.25 + offset / (seg.speed * len)))))
    case 'ramp-out': {
      const inner = Math.max(0, 1 - offset / (seg.speed * len))
      return Math.max(0, Math.min(len, 2 * len * (1 - Math.sqrt(inner))))
    }
    case 'slow-mo':
      return Math.max(0, Math.min(len, offset / (seg.speed * 0.5)))
    case 'constant':
    default:
      return Math.max(0, Math.min(len, offset / seg.speed))
  }
}

/** Timeline length of one segment (speed stretches it; frozen = freezeSeconds). */
export function segmentTimelineLength(seg: VideoSegment): number {
  if (isFrozenSegment(seg)) return seg.freezeSeconds
  return (seg.sourceEnd - seg.sourceStart) / segmentAverageSpeed(seg)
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
        sourceTime: segmentSourceAt(seg, Math.max(0, timelineSeconds - t)),
      }
    }
    t += len
  }
  return null
}

/**
 * CSS filter string for an effect. Effects are temporal only now
 * (fades / motion), so no effect produces a colour filter: 'none'
 * for anything else.
 */
export function effectFilter(_effect: EffectId): string {
  return 'none'
}

/** Canvas 2d filter string for an effect (same look as the preview). */
export function effectCanvasFilter(effect: EffectId): string {
  return effectFilter(effect)
}

/** 0..1 gain factor for a music track's fades at a local time. */
export function musicFadeFactor(track: MusicTrack, localSeconds: number): number {
  let factor = 1
  const fadeIn = track.fadeIn ?? 0
  const fadeOut = track.fadeOut ?? 0
  if (fadeIn > 0) factor = Math.min(factor, localSeconds / fadeIn)
  if (fadeOut > 0) factor = Math.min(factor, (track.duration - localSeconds) / fadeOut)
  return Math.max(0, Math.min(1, factor))
}

function lerp(a: number, b: number, f: number): number {
  return a + (b - a) * f
}

function lerpKeyframeState(
  from: { x: number; y: number; scale: number; opacity: number },
  to: { x: number; y: number; scale: number; opacity: number },
  f: number,
): { x: number; y: number; scale: number; opacity: number } {
  return {
    x: lerp(from.x, to.x, f),
    y: lerp(from.y, to.y, f),
    scale: lerp(from.scale, to.scale, f),
    opacity: lerp(from.opacity, to.opacity, f),
  }
}

/**
 * Keyframe interpolation. Keyframes sorted by t. No keyframes -> base.
 * Before the first keyframe lerp base -> first; between two keyframes
 * lerp; after the last hold it.
 */
export function interpolateKeyframes(
  keyframes: OverlayKeyframe[],
  t01: number,
  base: { x: number; y: number; scale: number; opacity: number },
): { x: number; y: number; scale: number; opacity: number } {
  const keys = [...(keyframes ?? [])].sort((a, b) => a.t - b.t)
  if (keys.length === 0) return { ...base }
  const t = Math.max(0, Math.min(1, t01))
  const first = keys[0]
  if (t <= first.t) {
    if (first.t <= 0) return { x: first.x, y: first.y, scale: first.scale, opacity: first.opacity }
    return lerpKeyframeState(base, first, t / first.t)
  }
  for (let i = 0; i < keys.length - 1; i += 1) {
    const a = keys[i]
    const b = keys[i + 1]
    if (t <= b.t) {
      if (b.t <= a.t) return { x: b.x, y: b.y, scale: b.scale, opacity: b.opacity }
      return lerpKeyframeState(a, b, (t - a.t) / (b.t - a.t))
    }
  }
  const last = keys[keys.length - 1]
  return { x: last.x, y: last.y, scale: last.scale, opacity: last.opacity }
}

/**
 * Visual state of a text overlay at `localSeconds` (timeline time
 * minus overlay.start).
 */
export function textVisualState(overlay: TextOverlay, localSeconds: number): TextVisualState {
  const dur = Math.max(0.1, overlay.duration)
  const local = localSeconds
  const t01 = Math.max(0, Math.min(1, local / dur))
  const base = interpolateKeyframes(overlay.keyframes ?? [], t01, {
    x: overlay.x,
    y: overlay.y,
    scale: 1,
    opacity: 1,
  })
  let { x, y, scale } = base
  let alpha = base.opacity
  let text = overlay.text
  switch (overlay.animation ?? 'none') {
    case 'fade':
      alpha *= Math.min(1, local / 0.3)
      if (local > dur - 0.3) alpha *= Math.max(0, (dur - local) / 0.3)
      break
    case 'pop': {
      const p = Math.min(1, local / 0.35)
      const s = 1 + 2.70158 * Math.pow(p - 1, 3) + 1.70158 * Math.pow(p - 1, 2)
      scale *= 0.6 + 0.4 * s
      break
    }
    case 'slide':
      y += 0.08 * (1 - Math.min(1, local / 0.3))
      break
    case 'typewriter':
      text = overlay.text.slice(0, Math.max(1, Math.ceil(local / 0.06)))
      break
    case 'none':
    default:
      break
  }
  return {
    x,
    y,
    scale,
    opacity: base.opacity,
    text,
    alpha: Math.max(0, Math.min(1, alpha)),
  }
}

/** Visual state of a sticker overlay: keyframe interpolation only. */
export function stickerVisualState(
  overlay: StickerOverlay,
  localSeconds: number,
): { x: number; y: number; scale: number; opacity: number } {
  const dur = Math.max(0.1, overlay.duration)
  const t01 = Math.max(0, Math.min(1, localSeconds / dur))
  return interpolateKeyframes(overlay.keyframes ?? [], t01, {
    x: overlay.x,
    y: overlay.y,
    scale: overlay.scale,
    opacity: overlay.opacity ?? 1,
  })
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

const OLD_LOOK_EFFECTS: Record<string, FilterId> = {
  bw: 'bw',
  warm: 'warm',
  cool: 'cool',
  vivid: 'vivid',
}

const NEW_EFFECTS: EffectId[] = ['none', 'fade-in', 'fade-out', 'fade-in-out', 'zoom-in', 'shake', 'glitch']

/**
 * Fill every new field with its default and migrate old look effects
 * (`bw`/`warm`/`cool`/`vivid` in `effect` -> `filter`, `effect` =
 * `'none'`). Old drafts load without loss.
 */
export function migrateEdit(edit: EditorEdit): EditorEdit {
  if (!edit) return edit
  if (!Array.isArray(edit.segments)) edit.segments = []
  if (!Array.isArray(edit.texts)) edit.texts = []
  if (!Array.isArray(edit.stickers)) edit.stickers = []
  if (!Array.isArray(edit.pips)) edit.pips = []
  if (!Array.isArray(edit.music)) edit.music = []
  for (const seg of edit.segments) {
    const oldEffect = (seg as unknown as { effect?: string }).effect
    if (oldEffect && OLD_LOOK_EFFECTS[oldEffect]) {
      seg.filter = OLD_LOOK_EFFECTS[oldEffect]
      seg.effect = 'none'
    } else if (!oldEffect || !NEW_EFFECTS.includes(oldEffect as EffectId)) {
      seg.effect = 'none'
    }
    if (!seg.filter) seg.filter = 'none'
    if (!seg.transition || typeof seg.transition !== 'object') {
      seg.transition = { type: 'none', duration: 0.5 }
    } else {
      if (!seg.transition.type) seg.transition.type = 'none'
      if (typeof seg.transition.duration !== 'number' || seg.transition.duration <= 0) {
        seg.transition.duration = 0.5
      }
    }
    if (!seg.speedCurve) seg.speedCurve = 'constant'
    if (typeof seg.freezeSeconds !== 'number') seg.freezeSeconds = 0
    if (typeof seg.speed !== 'number' || seg.speed <= 0) seg.speed = 1
    if (typeof seg.volume !== 'number') seg.volume = 1
  }
  for (const text of edit.texts) {
    if (!text.animation) text.animation = 'none'
    if (!text.style) text.style = 'plain'
    if (!text.blend) text.blend = 'normal'
    if (!Array.isArray(text.keyframes)) text.keyframes = []
  }
  for (const sticker of edit.stickers) {
    if (typeof sticker.opacity !== 'number') sticker.opacity = 1
    if (!sticker.blend) sticker.blend = 'normal'
    if (!Array.isArray(sticker.keyframes)) sticker.keyframes = []
  }
  for (const pip of edit.pips) {
    if (typeof pip.opacity !== 'number') pip.opacity = 1
    if (!pip.blend) pip.blend = 'normal'
  }
  for (const track of edit.music) {
    if (!track.kind) track.kind = 'music'
    if (typeof track.fadeIn !== 'number') track.fadeIn = 0
    if (typeof track.fadeOut !== 'number') track.fadeOut = 0
  }
  return edit
}

export function loadDraft(projectId: string): EditorEdit | null {
  try {
    const raw = window.localStorage.getItem(draftKey(projectId))
    if (!raw) return null
    const parsed = JSON.parse(raw) as EditorEdit
    if (parsed.version !== 1 || !Array.isArray(parsed.segments) || parsed.segments.length === 0) {
      return null
    }
    return migrateEdit(parsed)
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
