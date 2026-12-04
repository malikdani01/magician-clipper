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

import type { CaptionSegment } from './editor-captions'
import type { AdvancedMask } from './editor-masks'
import type { ColourGradeSettings } from './editor-curves'
import type { CustomLut } from './editor-luts'
import {
  normaliseVelocityCurve,
  velocityAverageMultiplier,
  velocityMultiplierAt,
  velocityPosFromSource,
  velocitySourceOffset,
  type BezierVelocityCurve,
} from './editor-velocity'

export type { BezierVelocityCurve }
export type { AdvancedMask }
export type { ColourGradeSettings }
export type { CustomLut }

export type RatioId = 'original' | '9:16' | '1:1' | '4:5' | '4:3' | '16:9' | '3:4' | '2:3' | '21:9'

/** Temporal effects only (fades + motion). Looks live in FilterId. */
export type EffectId =
  | 'none'
  | 'fade-in'
  | 'fade-out'
  | 'fade-in-out'
  | 'zoom-in'
  | 'shake'
  | 'glitch'
  | 'blur-soft'
  | 'pixelate'
  | 'vhs'
  | 'light-leak'
  | 'old-film'

export const EFFECTS: { id: EffectId; label: string }[] = [
  { id: 'none', label: 'None' },
  { id: 'fade-in', label: 'Fade in' },
  { id: 'fade-out', label: 'Fade out' },
  { id: 'fade-in-out', label: 'Fade in + out' },
  { id: 'zoom-in', label: 'Zoom in' },
  { id: 'shake', label: 'Shake' },
  { id: 'glitch', label: 'Glitch' },
  { id: 'blur-soft', label: 'Blur' },
  { id: 'pixelate', label: 'Pixelate' },
  { id: 'vhs', label: 'VHS' },
  { id: 'light-leak', label: 'Light leak' },
  { id: 'old-film', label: 'Old film' },
]

/** Colour looks, separate from temporal effects. */
export type FilterId =
  | 'none' | 'bw' | 'sepia' | 'vintage' | 'vivid' | 'cool'
  | 'warm' | 'fade' | 'noir' | 'blur' | 'dramatic' | 'golden'
  | 'teal-orange' | 'cross-process' | 'lomo' | 'polaroid'
  | 'night' | 'sunset' | 'mono-red' | 'cold-blue'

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
  { id: 'teal-orange', label: 'Teal-Orange' },
  { id: 'cross-process', label: 'Cross Process' },
  { id: 'lomo', label: 'Lomo' },
  { id: 'polaroid', label: 'Polaroid' },
  { id: 'night', label: 'Night' },
  { id: 'sunset', label: 'Sunset' },
  { id: 'mono-red', label: 'Mono Red' },
  { id: 'cold-blue', label: 'Cold Blue' },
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
    case 'teal-orange':
      return 'contrast(1.15) saturate(1.3) hue-rotate(-8deg) sepia(0.2)'
    case 'cross-process':
      return 'contrast(1.2) brightness(1.05) saturate(1.4) hue-rotate(12deg)'
    case 'lomo':
      return 'contrast(1.3) saturate(1.5) brightness(0.95) sepia(0.25)'
    case 'polaroid':
      return 'brightness(1.12) contrast(0.9) saturate(0.85) sepia(0.3)'
    case 'night':
      return 'brightness(0.85) contrast(1.2) saturate(0.8) hue-rotate(20deg)'
    case 'sunset':
      return 'sepia(0.6) saturate(1.7) hue-rotate(-15deg) brightness(1.03)'
    case 'mono-red':
      return 'grayscale(1) sepia(1) hue-rotate(-45deg) saturate(2)'
    case 'cold-blue':
      return 'brightness(1.02) contrast(1.1) saturate(1.1) hue-rotate(35deg)'
    case 'none':
    default:
      return 'none'
  }
}

/** Per-segment colour adjustment sliders (round 3, §1). */
export interface ColorAdjust {
  brightness: number // 0.5..1.5, default 1
  contrast: number // 0.5..1.5, default 1
  saturation: number // 0..2, default 1
  warmth: number // -1..1, default 0 (negative = cool, positive = warm)
  sharpness: number // 0..1, default 0
}

export const DEFAULT_COLOR_ADJUST: ColorAdjust = {
  brightness: 1, contrast: 1, saturation: 1, warmth: 0, sharpness: 0,
}

function fmt(n: number): string {
  return String(Math.round(n * 1000) / 1000)
}

/**
 * CSS filter string for a colour adjustment. The look filter
 * (`filterCanvasFilter`) is NOT included — the caller composes
 * `` `${filterCanvasFilter(seg.filter)} ${colorAdjustFilter(seg.color)}` ``.
 * All-neutral adjustment returns `'none'`.
 */
export function colorAdjustFilter(adj: ColorAdjust): string {
  const a: ColorAdjust = { ...DEFAULT_COLOR_ADJUST, ...(adj ?? {}) }
  const parts: string[] = []
  if (a.brightness !== 1) parts.push(`brightness(${fmt(a.brightness)})`)
  if (a.contrast !== 1) parts.push(`contrast(${fmt(a.contrast)})`)
  if (a.saturation !== 1) parts.push(`saturate(${fmt(a.saturation)})`)
  if (a.warmth > 0) {
    parts.push(`sepia(${fmt(a.warmth * 0.5)}) hue-rotate(-8deg)`)
  } else if (a.warmth < 0) {
    const w = Math.abs(a.warmth)
    parts.push(`hue-rotate(${fmt(12 * w)}deg) saturate(${fmt(1 + 0.1 * w)})`)
  }
  if (a.sharpness > 0) parts.push('url(#editor-sharpen)')
  return parts.length > 0 ? parts.join(' ') : 'none'
}

/** Composed canvas filter: look filter + colour adjustment. */
export function composedCanvasFilter(filter: FilterId, color?: ColorAdjust): string {
  const look = filterCanvasFilter(filter ?? 'none')
  const adj = colorAdjustFilter(color ?? DEFAULT_COLOR_ADJUST)
  if (look === 'none') return adj
  if (adj === 'none') return look
  return `${look} ${adj}`
}

export const RATIOS: { id: RatioId; label: string }[] = [
  { id: 'original', label: 'Original' },
  { id: '9:16', label: '9:16' },
  { id: '1:1', label: '1:1' },
  { id: '4:5', label: '4:5' },
  { id: '4:3', label: '4:3' },
  { id: '16:9', label: '16:9' },
  { id: '3:4', label: '3:4' },
  { id: '2:3', label: '2:3' },
  { id: '21:9', label: '21:9' },
]

export const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2]

/** Segment speed range (round 4, item 16): 0.1x–100x. */
export const SEGMENT_SPEED_MIN = 0.1
export const SEGMENT_SPEED_MAX = 100

/** Named speed presets (round 4, item 16). */
export const SPEED_PRESETS: { id: string; label: string; speed: number }[] = [
  { id: 'montage', label: 'Montage', speed: 2 },
  { id: 'hero', label: 'Hero', speed: 0.5 },
  { id: 'bullet', label: 'Bullet', speed: 4 },
  { id: 'jump-cut', label: 'Jump Cut', speed: 1.5 },
]

/** Export frame rates (round 4, §1). */
export type ExportFps = 24 | 30

/** Export quality tiers -> MediaRecorder video bitrate. */
export type ExportQuality = 'lower' | 'recommended' | 'higher'

export const EXPORT_BITRATES: Record<ExportQuality, number> = {
  lower: 4_000_000,
  recommended: 8_000_000,
  higher: 12_000_000,
}

/** Export resolution menu (round 4, item 59): long edge in px. */
export const EXPORT_RESOLUTIONS: { id: number; label: string }[] = [
  { id: 360, label: '360p' },
  { id: 480, label: '480p' },
  { id: 720, label: '720p' },
  { id: 1080, label: '1080p' },
]

/** Transitions live on the INCOMING segment and consume time inside it. */
export type TransitionType =
  | 'none' | 'fade' | 'dissolve' | 'slide' | 'zoom'
  | 'wipe' | 'zoom-out' | 'spin' | 'glitch'
  | 'push' | 'iris' | 'flash' | 'cross-zoom'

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
  { id: 'wipe', label: 'Wipe' },
  { id: 'zoom-out', label: 'Zoom out' },
  { id: 'spin', label: 'Spin' },
  { id: 'glitch', label: 'Glitch' },
  { id: 'push', label: 'Push' },
  { id: 'iris', label: 'Iris' },
  { id: 'flash', label: 'Flash' },
  { id: 'cross-zoom', label: 'Cross zoom' },
]

/** One-tap edit presets (round 3, §2). `category` is the gallery bucket (round 4, §1). */
export interface EditTemplate {
  id: string
  label: string
  blurb: string
  filter: FilterId
  transition: TransitionType
  transitionDuration: number
  textStyle: TextStyle
  textAnimation: TextAnimation
  effect: EffectId
  category: string
}

/** Template gallery categories (round 4, §1). */
export const TEMPLATE_CATEGORIES = ['Cinematic', 'Social', 'Promo', 'Vlog']

export const EDIT_TEMPLATES: EditTemplate[] = [
  { id: 'cinematic', label: 'Cinematic', blurb: 'Dark, filmic, slow fades',
    filter: 'noir', transition: 'fade', transitionDuration: 0.8,
    textStyle: 'outline', textAnimation: 'fade', effect: 'none', category: 'Cinematic' },
  { id: 'beat-drop', label: 'Beat Drop', blurb: 'Punchy cuts, zoom transitions',
    filter: 'vivid', transition: 'zoom', transitionDuration: 0.3,
    textStyle: 'highlight', textAnimation: 'pop', effect: 'zoom-in', category: 'Social' },
  { id: 'vintage-film', label: 'Vintage Film', blurb: 'Warm, aged, soft dissolves',
    filter: 'vintage', transition: 'dissolve', transitionDuration: 0.8,
    textStyle: 'bar', textAnimation: 'fade', effect: 'fade-in', category: 'Cinematic' },
  { id: 'clean-minimal', label: 'Clean Minimal', blurb: 'Untouched, gentle fades',
    filter: 'none', transition: 'fade', transitionDuration: 0.5,
    textStyle: 'plain', textAnimation: 'none', effect: 'none', category: 'Vlog' },
  { id: 'bold-pop', label: 'Bold Pop', blurb: 'Loud colours, slide cuts',
    filter: 'vivid', transition: 'slide', transitionDuration: 0.4,
    textStyle: 'highlight', textAnimation: 'pop', effect: 'none', category: 'Social' },
  { id: 'golden-hour', label: 'Golden Hour', blurb: 'Warm glow, soft dissolves',
    filter: 'golden', transition: 'dissolve', transitionDuration: 0.6,
    textStyle: 'plain', textAnimation: 'fade', effect: 'fade-in', category: 'Cinematic' },
]

/** A user-saved template: a whole edit stored under a name + category. */
export interface UserTemplate {
  id: string
  name: string
  category: string
  createdAt: string
  edit: EditorEdit
}

const USER_TEMPLATES_KEY = 'magician-clipper.editor-templates.v1'

/** Load the user's saved templates (never throws — bad JSON reads as []). */
export function loadUserTemplates(): UserTemplate[] {
  try {
    const raw = window.localStorage.getItem(USER_TEMPLATES_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (t): t is UserTemplate =>
        !!t && typeof t === 'object' && typeof (t as UserTemplate).id === 'string'
        && (t as UserTemplate).edit !== undefined,
    )
  } catch {
    return []
  }
}

/** Save the current edit as a named template; returns the stored record. */
export function saveUserTemplate(name: string, category: string, edit: EditorEdit): UserTemplate {
  const record: UserTemplate = {
    id: newId(),
    name: name.trim() || 'Untitled template',
    category: TEMPLATE_CATEGORIES.includes(category) ? category : 'Social',
    createdAt: new Date().toISOString(),
    edit: JSON.parse(JSON.stringify(edit)) as EditorEdit,
  }
  const all = loadUserTemplates()
  all.push(record)
  try {
    window.localStorage.setItem(USER_TEMPLATES_KEY, JSON.stringify(all))
  } catch {
    // Storage full — the record still exists in memory for this session.
  }
  return record
}

/** Delete a user template by id (no-op when missing). */
export function deleteUserTemplate(id: string): void {
  try {
    const kept = loadUserTemplates().filter((t) => t.id !== id)
    window.localStorage.setItem(USER_TEMPLATES_KEY, JSON.stringify(kept))
  } catch {
    // Ignore storage errors.
  }
}

/**
 * Apply a template to an edit. Returns a NEW edit (never mutates):
 * filter + effect on every segment, transition (index > 0 only) on
 * every segment, style + animation on every existing text overlay.
 * Unknown id → the edit unchanged.
 */
export function applyTemplate(edit: EditorEdit, templateId: string): EditorEdit {
  const template = EDIT_TEMPLATES.find((t) => t.id === templateId)
  if (!template) return edit
  return {
    ...edit,
    segments: edit.segments.map((seg, i) => ({
      ...seg,
      filter: template.filter,
      effect: template.effect,
      transition: i > 0
        ? { type: template.transition, duration: template.transitionDuration }
        : { ...(seg.transition ?? { type: 'none', duration: 0.5 }) },
    })),
    texts: edit.texts.map((text) => ({
      ...text,
      style: template.textStyle,
      animation: template.textAnimation,
    })),
  }
}

export interface FrameTransition {
  type: TransitionType
  /** 0..1 progress through the transition */
  progress: number
  /** Snapshot of the previous segment's last frame, for dissolve/slide */
  prevFrame: HTMLCanvasElement | null
}

/**
 * Snapshot the video's current frame to an offscreen canvas at the
 * video's native size; null when the video is not ready. When `seg` is
 * given, the outgoing segment's colour look (filter + colour adjust) is
 * baked in, so a transition out of a filtered piece doesn't pop back to
 * full colour. Temporal effects (fade alpha / motion) are deliberately
 * NOT applied — the snapshot is the piece's last frame as a still.
 */
export function captureVideoFrame(
  video: HTMLVideoElement,
  seg?: VideoSegment,
): HTMLCanvasElement | null {
  if (video.readyState < 2 || video.videoWidth <= 0 || video.videoHeight <= 0) return null
  const canvas = document.createElement('canvas')
  canvas.width = video.videoWidth
  canvas.height = video.videoHeight
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  if (seg) ctx.filter = composedCanvasFilter(seg.filter ?? 'none', seg.color)
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
  ctx.filter = 'none'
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

/** Text fonts (round 3, §13, P1; round 4 adds display/script/condensed/rounded/custom). */
export type TextFont =
  | 'system' | 'serif' | 'mono' | 'hand'
  | 'display' | 'script' | 'condensed' | 'rounded' | 'custom'

export const TEXT_FONTS: { id: TextFont; label: string; family: string }[] = [
  { id: 'system', label: 'System', family: 'system-ui, sans-serif' },
  { id: 'serif', label: 'Serif', family: 'Georgia, serif' },
  { id: 'mono', label: 'Mono', family: 'ui-monospace, monospace' },
  { id: 'hand', label: 'Handwritten', family: '"Comic Sans MS", "Segoe Print", cursive' },
  { id: 'display', label: 'Display', family: "'Arial Black', 'Arial Bold', sans-serif" },
  { id: 'script', label: 'Script', family: "'Brush Script MT', 'Segoe Script', cursive" },
  { id: 'condensed', label: 'Condensed', family: "'Arial Narrow', 'Helvetica Neue Condensed', sans-serif" },
  { id: 'rounded', label: 'Rounded', family: "'Trebuchet MS', 'Comic Sans MS', sans-serif" },
  { id: 'custom', label: 'Uploaded font', family: 'system-ui, sans-serif' },
]

/**
 * Load a user-uploaded font file with the FontFace API and add it to
 * document.fonts. Returns the family name to store in
 * `overlay.customFontFamily` (with `font: 'custom'`). Throws a plain
 * Error on failure. Family names are sanitised (alphanumerics + spaces
 * only) and prefixed 'ClipperFont-'.
 */
export async function registerCustomFont(name: string, file: File): Promise<string> {
  const clean = (name ?? '').replace(/[^A-Za-z0-9 ]/g, '').trim().replace(/\s+/g, ' ') || 'Uploaded'
  const family = `ClipperFont-${clean}`
  const buffer = await file.arrayBuffer()
  const face = new FontFace(family, buffer)
  await face.load()
  document.fonts.add(face)
  return family
}

/**
 * Canvas font family for a text font id (falls back to System).
 * `font === 'custom'` returns `customFamily` when given.
 */
export function textFontFamily(font: TextFont | undefined, customFamily?: string): string {
  if (font === 'custom') {
    return customFamily && customFamily.trim().length > 0 ? customFamily : TEXT_FONTS[0].family
  }
  return TEXT_FONTS.find((f) => f.id === font)?.family ?? TEXT_FONTS[0].family
}

export type BlendMode =
  | 'normal' | 'screen' | 'multiply' | 'overlay' | 'lighten'
  | 'plus-lighter' | 'difference' | 'exclusion' | 'hue' | 'saturation' | 'color' | 'luminosity'

export const BLEND_MODES: { id: BlendMode; label: string }[] = [
  { id: 'normal', label: 'Normal' },
  { id: 'screen', label: 'Screen' },
  { id: 'multiply', label: 'Multiply' },
  { id: 'overlay', label: 'Overlay' },
  { id: 'lighten', label: 'Lighten' },
  { id: 'plus-lighter', label: 'Add' },
  { id: 'difference', label: 'Difference' },
  { id: 'exclusion', label: 'Exclusion' },
  { id: 'hue', label: 'Hue' },
  { id: 'saturation', label: 'Saturation' },
  { id: 'color', label: 'Color' },
  { id: 'luminosity', label: 'Luminosity' },
]

/**
 * Canvas composite operation for a blend mode ('normal' -> 'source-over').
 * 'Add' has no canvas composite of its own — the id is 'plus-lighter'
 * (the CSS name for additive blending, so the HTML preview accepts it
 * too) and it maps to canvas 'lighter', which IS the additive composite.
 */
export function blendComposite(blend: BlendMode): GlobalCompositeOperation {
  switch (blend) {
    case 'normal':
      return 'source-over'
    case 'plus-lighter':
      return 'lighter'
    default:
      return blend
  }
}

/** Overlay masks (round 3, §4). */
export type MaskId = 'none' | 'circle' | 'rect' | 'gradient'

export const MASKS: { id: MaskId; label: string }[] = [
  { id: 'none', label: 'None' },
  { id: 'circle', label: 'Circle' },
  { id: 'rect', label: 'Rectangle' },
  { id: 'gradient', label: 'Fade' },
]

// ---------------------------------------------------------------------------
// Round 5 types (items 2–5, 9, 11, 12, 33–34, 55–56)
// ---------------------------------------------------------------------------

/** Text effects (round 5, items 9 + 33): '3d' is extruded text, the rest are fills/glows. */
export type TextEffect = 'none' | 'neon' | 'long-shadow' | 'gradient-fill' | '3d'

export const TEXT_EFFECTS: { id: TextEffect; label: string }[] = [
  { id: 'none', label: 'None' },
  { id: 'neon', label: 'Neon glow' },
  { id: 'long-shadow', label: 'Long shadow' },
  { id: 'gradient-fill', label: 'Gradient fill' },
  { id: '3d', label: '3D extruded' },
]

/** A time-ranged adjustment layer (round 5, item 4): grades everything below it. */
export interface AdjustmentLayer {
  id: string
  start: number
  end: number
  filter: FilterId
  /** Built-in or custom LUT id (see editor-luts.ts); null = no LUT. */
  lutId?: string | null
}

/** Multi-cam angles (round 5, item 12): two files of the same timeline, switched by time. */
export interface CamAngles {
  /** Music-track-style file id for angle A (the main source file when absent). */
  aFileId?: string
  /** File id for angle B (in the editor's cam-file map). */
  bFileId?: string
  /** Switches, sorted by t; the last switch at or before t wins. */
  switches: { t: number; angle: 'a' | 'b' }[]
}

/** Audio mastering (round 5, item 6). */
export interface MasteringSettings {
  enabled: boolean
  /** Loudness target in LUFS, default −14. */
  targetLufs: number
}

export const DEFAULT_MASTERING_SETTINGS: MasteringSettings = {
  enabled: false,
  targetLufs: -14,
}

/** Ducking profiles (round 5, item 37): how far music ducks under voice. */
export type DuckingProfileId = 'voiceover' | 'music' | 'podcast'

export const DUCKING_PROFILES: Record<DuckingProfileId, { label: string; depth: number }> = {
  voiceover: { label: 'Voiceover', depth: 0.25 },
  music: { label: 'Music', depth: 0.5 },
  podcast: { label: 'Podcast', depth: 0.15 },
}

/** Named PIP geometry presets (round 5, item 55). */
export interface PipPreset {
  id: string
  label: string
  x: number
  y: number
  w: number
  borderWidth: number
  borderColor: string
  shadow: number
}

export const PIP_PRESETS: PipPreset[] = [
  { id: 'bottom-right', label: 'Bottom right', x: 0.62, y: 0.62, w: 0.32, borderWidth: 0, borderColor: '#ffffff', shadow: 0 },
  { id: 'bottom-left', label: 'Bottom left', x: 0.06, y: 0.62, w: 0.32, borderWidth: 0, borderColor: '#ffffff', shadow: 0 },
  { id: 'top-right', label: 'Top right', x: 0.62, y: 0.06, w: 0.32, borderWidth: 0, borderColor: '#ffffff', shadow: 0 },
  { id: 'top-left', label: 'Top left', x: 0.06, y: 0.06, w: 0.32, borderWidth: 0, borderColor: '#ffffff', shadow: 0 },
  { id: 'center', label: 'Centre', x: 0.3, y: 0.3, w: 0.4, borderWidth: 0, borderColor: '#ffffff', shadow: 0 },
  { id: 'framed', label: 'Framed corner', x: 0.62, y: 0.62, w: 0.32, borderWidth: 3, borderColor: '#ffffff', shadow: 0.4 },
]

/** Apply a PIP preset's geometry to an overlay (new overlay, never mutates). */
export function applyPipPreset(pip: PipOverlay, presetId: string): PipOverlay {
  const preset = PIP_PRESETS.find((p) => p.id === presetId)
  if (!preset) return pip
  return {
    ...pip,
    x: preset.x,
    y: preset.y,
    w: preset.w,
    borderWidth: preset.borderWidth,
    borderColor: preset.borderColor,
    shadow: preset.shadow,
  }
}

/** Safe-area presets per platform (round 5, item 56): 0..1 insets from each edge. */
export type SafeAreaPlatform = 'tiktok' | 'instagram' | 'youtube'

export const SAFE_AREA_PRESETS: Record<
  SafeAreaPlatform,
  { label: string; top: number; bottom: number; left: number; right: number }
> = {
  tiktok: { label: 'TikTok', top: 0.12, bottom: 0.18, left: 0.05, right: 0.05 },
  instagram: { label: 'Instagram', top: 0.1, bottom: 0.15, left: 0.05, right: 0.05 },
  youtube: { label: 'YouTube', top: 0.08, bottom: 0.12, left: 0.05, right: 0.05 },
}

export function safeAreaFor(platform: SafeAreaPlatform): {
  label: string
  top: number
  bottom: number
  left: number
  right: number
} {
  return SAFE_AREA_PRESETS[platform] ?? SAFE_AREA_PRESETS.tiktok
}

/** Chroma key (green screen) for PIP overlays (round 3, §3). */
export interface ChromaKey {
  enabled: boolean
  /** CSS hex colour, default '#00ff00' */
  color: string
  /** 0..1, default 0.3 — max colour distance still keyed out */
  tolerance: number
  /** 0..1, default 0 — green spill suppression on edge pixels (round 4, item 32) */
  spill: number
  /** 0..1, default 0.15 — feather width past `tolerance` (round 4, item 32) */
  feather: number
}

export const DEFAULT_CHROMA_KEY: ChromaKey = {
  enabled: false, color: '#00ff00', tolerance: 0.3, spill: 0, feather: 0.15,
}

function parseHexColor(hex: string): { r: number; g: number; b: number } | null {
  const m = /^#?([0-9a-f]{6})$/i.exec((hex ?? '').trim())
  if (!m) return null
  const v = parseInt(m[1], 16)
  return { r: (v >> 16) & 0xff, g: (v >> 8) & 0xff, b: v & 0xff }
}

/**
 * Pure chroma-key: returns a canvas the same size with keyed-out pixels
 * transparent. Distance is measured in RGB space, normalised by
 * `255 * sqrt(3)`; pixels with distance < `tolerance` become fully
 * transparent, distance in `[tolerance, tolerance + feather]` feathers
 * linearly. `enabled: false` → returns `src` unchanged.
 * Spill suppression (`spill` > 0): on partially-keyed edge pixels the
 * green channel is pulled toward the larger of R/B, removing the green
 * fringe without touching fully opaque pixels.
 */
export function applyChromaKey(src: HTMLCanvasElement, key: ChromaKey): HTMLCanvasElement {
  if (!key?.enabled) return src
  const target = parseHexColor(key.color ?? DEFAULT_CHROMA_KEY.color)
  if (!target) return src
  const tolerance = Math.max(0, Math.min(1, key.tolerance ?? DEFAULT_CHROMA_KEY.tolerance))
  const feather = Math.max(0.01, Math.min(1, key.feather ?? DEFAULT_CHROMA_KEY.feather))
  const spill = Math.max(0, Math.min(1, key.spill ?? 0))
  const norm = 255 * Math.sqrt(3)
  const out = document.createElement('canvas')
  out.width = src.width
  out.height = src.height
  const outCtx = out.getContext('2d')
  const srcCtx = src.getContext('2d')
  if (!outCtx || !srcCtx) return src
  outCtx.drawImage(src, 0, 0)
  const image = outCtx.getImageData(0, 0, out.width, out.height)
  const data = image.data
  for (let i = 0; i < data.length; i += 4) {
    const dr = data[i] - target.r
    const dg = data[i + 1] - target.g
    const db = data[i + 2] - target.b
    const dist = Math.sqrt(dr * dr + dg * dg + db * db) / norm
    if (dist < tolerance) {
      data[i + 3] = 0
    } else if (dist < tolerance + feather) {
      const f = (dist - tolerance) / feather
      data[i + 3] = Math.round(data[i + 3] * f)
      if (spill > 0) {
        // Edge pixel: pull the key colour channel toward max(R, B).
        const m = Math.max(data[i], data[i + 2])
        data[i + 1] = Math.round(data[i + 1] + (m - data[i + 1]) * spill * (1 - f))
      }
    } else if (spill > 0 && data[i + 1] > data[i] && data[i + 1] > data[i + 2]) {
      // Fully opaque but still green-dominant (spill halo just outside
      // the feather band): suppress gently, scaled by distance.
      const m = Math.max(data[i], data[i + 2])
      const excess = Math.min(1, (data[i + 1] - m) / 128)
      data[i + 1] = Math.round(data[i + 1] - (data[i + 1] - m) * spill * excess * 0.5)
    }
  }
  outCtx.putImageData(image, 0, 0)
  return out
}

export interface OverlayKeyframe {
  /** 0..1 of the overlay's own duration */
  t: number
  x: number
  y: number
  scale: number
  opacity: number
}

/** Crop window as 0..1 fractions of the SOURCE frame (round 4, §1). */
export interface SegmentCrop {
  x: number
  y: number
  w: number
  h: number
}

export const DEFAULT_SEGMENT_CROP: SegmentCrop = { x: 0, y: 0, w: 1, h: 1 }

/**
 * A video keyframe (round 4, item 17): t is 0..1 of the segment's
 * timeline length; x/y are 0..1 offsets from centre (0,0 = centred);
 * scale multiplies the cover scale; rotate is extra degrees on top of
 * seg.rotate + seg.fineRotate.
 */
export interface VideoKeyframe {
  t: number
  x: number
  y: number
  scale: number
  opacity: number
  rotate: number
}

export interface VideoVisualState {
  x: number
  y: number
  scale: number
  opacity: number
  rotate: number
}

/**
 * Interpolated video keyframes at `t01` (0..1 of the segment length).
 * Reuses the overlay keyframe math with a base of centred / scale 1 /
 * opacity 1 / rotate 0.
 */
export function interpolateVideoKeyframes(
  keyframes: VideoKeyframe[],
  t01: number,
): VideoVisualState {
  const base = { x: 0, y: 0, scale: 1, opacity: 1 }
  const keys = [...(keyframes ?? [])].sort((a, b) => a.t - b.t)
  if (keys.length === 0) return { ...base, rotate: 0 }
  const state = interpolateKeyframes(keys, t01, base)
  const t = Math.max(0, Math.min(1, t01))
  const first = keys[0]
  let rotate: number
  if (t <= first.t) {
    rotate = first.t <= 0 ? first.rotate : (first.rotate * t) / first.t
  } else {
    let done = false
    rotate = keys[keys.length - 1].rotate
    for (let i = 0; i < keys.length - 1; i += 1) {
      const a = keys[i]
      const b = keys[i + 1]
      if (t <= b.t) {
        rotate = b.t <= a.t ? b.rotate : a.rotate + ((b.rotate - a.rotate) * (t - a.t)) / (b.t - a.t)
        done = true
        break
      }
    }
    if (!done) rotate = keys[keys.length - 1].rotate
  }
  return { ...state, rotate }
}

/**
 * Visual state of a video segment at `posInSegSeconds` (round 4, item 17):
 * keyframe interpolation + Ken Burns. The caller applies it in the
 * transform stack (translate x/y, extra scale, extra rotate, alpha).
 */
export function segmentVisualState(
  seg: VideoSegment,
  posInSegSeconds: number,
  segLenSeconds: number,
): VideoVisualState {
  const len = segLenSeconds > 0 ? segLenSeconds : 1
  const t01 = Math.max(0, Math.min(1, posInSegSeconds / len))
  const state = interpolateVideoKeyframes(seg.keyframes ?? [], t01)
  const kb = seg.kenBurns ?? 'none'
  if (kb === 'in') {
    state.scale *= 1 + 0.15 * t01
    state.x += -0.02 + 0.04 * t01
  } else if (kb === 'out') {
    state.scale *= 1.15 - 0.15 * t01
    state.x += 0.02 - 0.04 * t01
  }
  return state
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
  /** Per-segment colour adjustment (round 3, §1). */
  color: ColorAdjust
  /** Play the segment backwards (round 3, §7). Muted — no audio. */
  reversed: boolean
  /** Background removal (round 3, §8/§10). */
  removeBackground: boolean
  /** 'off' | 'cutout' | 'color' — effective only when removeBackground. */
  bgMode: 'off' | 'cutout' | 'color'
  /** Background replacement colour for 'color' mode. */
  bgColor: string
  /** 0..1 effect strength, default 1 (round 4, item 26). */
  effectIntensity: number
  /** 0..1 look-filter strength, default 1 (round 4, item 27). */
  filterIntensity: number
  /** Manual crop, 0..1 fractions of the source frame (round 4, item 4). */
  crop: SegmentCrop
  /** Free-angle rotate in degrees, -45..45, default 0 (round 4, item 4). */
  fineRotate: number
  /** Video keyframes (round 4, item 17). */
  keyframes: VideoKeyframe[]
  /** Ken Burns pan-and-zoom (round 4, item 29). */
  kenBurns: 'none' | 'in' | 'out'
  /** 0..1 radial edge darkening, default 0 (round 4, item 30). */
  vignette: number
  /** 0..1 film grain, default 0 (round 4, item 30). */
  grain: number
  /** Stabilization requested (round 4, item 11) — only applied when
   * motion data was actually computed; otherwise renders unstabilized. */
  stabilize: boolean
  /** Custom Bezier velocity curve (round 5, item 2). Overrides
   * `speedCurve` when present; null/undefined = named curve. */
  velocityCurve?: BezierVelocityCurve | null
  /** Freeform polygon mask (round 5, item 3). */
  advancedMask?: AdvancedMask | null
  /** Background-replacement image file id (round 5, item 8): the
   * editor holds the File in its bg-image map; the model stores only
   * the id, so drafts stay JSON. Drawn behind the cutout person. */
  bgImageId?: string | null
  /** Nested sequence (round 5, item 11): a sub-timeline edited in
   * place; export flattens it (max depth 1). */
  nested?: EditorEdit | null
  /** Clip note / comment (round 5, item 47). */
  note?: string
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
  /** Text font (round 3, §13). */
  font: TextFont
  /** Overlay mask (round 3, §4). */
  mask: MaskId
  keyframes: OverlayKeyframe[]
  /** Stroke width in px at font-size 1.0 scale, default 0.08; 0 = no stroke (round 4, item 33). */
  strokeWidth: number
  /** 0..1 drop-shadow strength, default 0 (round 4, item 33). */
  shadow: number
  /** Letter spacing in em units, -0.05..0.3, default 0 (round 4, item 33). */
  letterSpacing: number
  /** Text alignment within its box, default 'center' (round 4, item 38). */
  align: 'left' | 'center' | 'right'
  /** Line height multiplier, 0.9..2.0, default 1.15 (round 4, item 38). */
  lineHeight: number
  /** 'none' | 'arc' — arc bends the text along a circle (round 4, item 35). */
  curve: 'none' | 'arc'
  /** Background shape: 'none' | 'rounded' (bar) | 'badge' (pill) | 'underline' (round 4, item 34). */
  bgShape: 'none' | 'rounded' | 'badge' | 'underline'
  /** Family name of a user-uploaded font (round 4, item 39). */
  customFontFamily?: string
  /** Gemini voice name for this overlay's speech (round 4, §5). */
  ttsVoice?: string
  /** Music-track id of the generated speech (round 4, §5). */
  ttsAudioId?: string
  /** Word timestamps for karaoke highlight, relative to overlay start (round 4, item 36). */
  words?: { start: number; end: number; text: string }[]
  /** Text effect: neon / long shadow / gradient fill / 3D (round 5, items 9 + 33). */
  textEffect?: TextEffect
  /** Outline gradient (round 5, item 9): stroke gradient from/to when style is 'outline'. */
  outlineGradient?: { from: string; to: string } | null
  /** 3D extrusion depth in px at font-size 1.0 scale (round 5, item 9). */
  extrudeDepth?: number
  /** Freeform polygon mask (round 5, item 3). */
  advancedMask?: AdvancedMask | null
}

/** Preset text card (round 4, item 14): one-tap styled text. */
export interface TextCard {
  id: string
  label: string
  text: string
  style: TextStyle
  animation: TextAnimation
  font: TextFont
  color: string
  size: number
  bold: boolean
}

export const TEXT_CARDS: TextCard[] = [
  { id: 'bold-title', label: 'Bold Title', text: 'WATCH THIS', style: 'outline', animation: 'pop', font: 'display', color: '#ffffff', size: 0.09, bold: true },
  { id: 'lower-third', label: 'Lower Third', text: 'Your Name Here', style: 'bar', animation: 'slide', font: 'system', color: '#ffffff', size: 0.055, bold: true },
  { id: 'quote', label: 'Quote', text: '“Keep going — it all adds up.”', style: 'plain', animation: 'fade', font: 'serif', color: '#ffffff', size: 0.06, bold: false },
  { id: 'sale-badge', label: 'Sale Badge', text: '50% OFF TODAY', style: 'highlight', animation: 'pop', font: 'display', color: '#111111', size: 0.075, bold: true },
  { id: 'subscribe', label: 'Subscribe', text: 'Subscribe for more', style: 'bar', animation: 'fade', font: 'rounded', color: '#ffffff', size: 0.06, bold: true },
  { id: 'neon', label: 'Neon', text: 'NEW DROP', style: 'outline', animation: 'pop', font: 'condensed', color: '#22d3ee', size: 0.08, bold: true },
]

/** Turn a preset card into overlay fields (id/start/duration/x/y/keyframes/mask/tts left to the caller). */
export function textCardToOverlay(
  card: TextCard,
): Omit<TextOverlay, 'id' | 'start' | 'duration' | 'x' | 'y' | 'keyframes' | 'mask' | 'customFontFamily' | 'ttsVoice' | 'ttsAudioId'> {
  return {
    text: card.text,
    size: card.size,
    color: card.color,
    bold: card.bold,
    animation: card.animation,
    style: card.style,
    blend: 'normal',
    font: card.font,
    strokeWidth: 0.08,
    shadow: 0,
    letterSpacing: 0,
    align: 'center',
    lineHeight: 1.15,
    curve: 'none',
    bgShape: card.style === 'bar' || card.style === 'highlight' ? 'rounded' : 'none',
  }
}

/** Caption style presets (round 4, item 37). */
export type CaptionStylePreset = 'tiktok' | 'youtube' | 'netflix' | 'minimal'

export const CAPTION_STYLE_PRESETS: {
  id: CaptionStylePreset
  label: string
  style: TextStyle
  font: TextFont
  color: string
  size: number
  bold: boolean
}[] = [
  { id: 'tiktok', label: 'TikTok', style: 'highlight', font: 'system', color: '#ffffff', size: 0.075, bold: true },
  { id: 'youtube', label: 'YouTube', style: 'bar', font: 'system', color: '#ffffff', size: 0.06, bold: true },
  { id: 'netflix', label: 'Netflix', style: 'plain', font: 'serif', color: '#ffffff', size: 0.055, bold: false },
  { id: 'minimal', label: 'Minimal', style: 'plain', font: 'system', color: '#ffffff', size: 0.05, bold: false },
]

/**
 * One text overlay per caption segment, in a preset style (round 4,
 * item 37). Word timestamps ride along, re-based to the overlay start,
 * so the export/preview can karaoke-highlight the sounding word.
 * (id/keyframes/mask/tts fields are left to the caller.)
 */
export function captionSegmentsToOverlays(
  segments: CaptionSegment[],
  preset: CaptionStylePreset,
): Omit<TextOverlay, 'id' | 'keyframes' | 'mask' | 'customFontFamily' | 'ttsVoice' | 'ttsAudioId'>[] {
  const found = CAPTION_STYLE_PRESETS.find((p) => p.id === preset) ?? CAPTION_STYLE_PRESETS[0]
  return segments.map((seg) => ({
    text: seg.text,
    start: seg.start,
    duration: Math.max(0.1, seg.end - seg.start),
    x: 0.5,
    y: 0.85,
    size: found.size,
    color: found.color,
    bold: found.bold,
    animation: 'none',
    style: found.style,
    blend: 'normal',
    font: found.font,
    strokeWidth: 0.08,
    shadow: 0,
    letterSpacing: 0,
    align: 'center',
    lineHeight: 1.15,
    curve: 'none',
    bgShape: found.style === 'bar' || found.style === 'highlight' ? 'rounded' : 'none',
    words: (seg.words ?? []).map((w) => ({
      start: Math.max(0, w.start - seg.start),
      end: Math.max(0, w.end - seg.start),
      text: w.text,
    })),
  }))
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
  /** Overlay mask (round 3, §4). */
  mask: MaskId
  keyframes: OverlayKeyframe[]
  /** Loop animation (round 4, item 50). */
  animation: StickerAnimation
  /** Follow a text overlay (round 5, item 34): the sticker sits at
   * the text's position + its own x/y offset. */
  followTextId?: string | null
  /** Freeform polygon mask (round 5, item 3). */
  advancedMask?: AdvancedMask | null
}

/** Sticker loop animations (round 4, item 50). */
export type StickerAnimation = 'none' | 'pulse' | 'spin' | 'bounce'

export const STICKER_ANIMATIONS: { id: StickerAnimation; label: string }[] = [
  { id: 'none', label: 'None' },
  { id: 'pulse', label: 'Pulse' },
  { id: 'spin', label: 'Spin' },
  { id: 'bounce', label: 'Bounce' },
]

/** Sticker library browser data (round 4, item 48): glyphs by category. */
export const STICKER_LIBRARY: { id: string; label: string; glyphs: string[] }[] = [
  { id: 'emoji', label: 'Emoji', glyphs: ['🔥', '❤️', '😂', '👏', '⭐', '🎉', '💯', '👀', '😍', '🚀', '💡', '🎵'] },
  { id: 'shapes', label: 'Shapes', glyphs: ['●', '■', '▲', '◆', '★', '♥', '⬟', '⬢'] },
  { id: 'arrows', label: 'Arrows', glyphs: ['➡️', '⬅️', '⬆️', '⬇️', '↗️', '↘️', '↩️', '⤴️'] },
  { id: 'badges', label: 'Badges', glyphs: ['✅', '❌', '⚠️', '💥', '✨', '🏆', '📌', '🔔'] },
]

/** Shape overlay (round 4, item 49). x/y = top-left 0..1, w/h = 0..1 of preview. */
export type ShapeKind = 'rect' | 'circle' | 'line' | 'arrow'

export interface ShapeOverlay {
  id: string
  kind: ShapeKind
  start: number
  duration: number
  x: number
  y: number
  w: number
  h: number
  fill: string
  stroke: string
  strokeWidth: number
  opacity: number
  blend: BlendMode
  mask: MaskId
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
  /** Chroma key (round 3, §3). */
  chroma: ChromaKey
  /** Overlay mask (round 3, §4). */
  mask: MaskId
  /** Freeform polygon mask (round 5, item 3). */
  advancedMask?: AdvancedMask | null
  /** Border width in px at 720p (round 5, item 55). */
  borderWidth?: number
  /** Border colour (round 5, item 55). */
  borderColor?: string
  /** Drop-shadow strength 0..1 (round 5, item 55). */
  shadow?: number
  /** Position keyframes (round 5, item 1) — motion tracking stores the
   * tracked path here; when present, the keyframed x/y is the CENTRE
   * of the PIP (the point it follows), unlike the base x/y which is
   * the top-left corner. */
  keyframes?: OverlayKeyframe[]
}

export type MusicKind = 'music' | 'detached' | 'voiceover' | 'sfx'

/** SFX category labels (round 4, §6): only meaningful for kind 'sfx'. */
export const SFX_CATEGORIES = ['whoosh', 'pop', 'ding', 'riser', 'impact', 'ambient', 'other'] as const
export type SfxCategory = (typeof SFX_CATEGORIES)[number]

/** Voice effects (round 3, §12, P1). */
export type VoiceEffect = 'none' | 'chipmunk' | 'deep' | 'slow'

export const VOICE_EFFECTS: { id: VoiceEffect; label: string; rate: number }[] = [
  { id: 'none', label: 'None', rate: 1 },
  { id: 'chipmunk', label: 'Chipmunk', rate: 1.5 },
  { id: 'deep', label: 'Deep', rate: 0.7 },
  { id: 'slow', label: 'Slow voice', rate: 0.5 },
]

/** Playback rate for a voice effect id (falls back to 1). */
export function voiceEffectRate(effect: VoiceEffect | undefined): number {
  return VOICE_EFFECTS.find((v) => v.id === effect)?.rate ?? 1
}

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
  /** Voice effect (round 3, §12). */
  voiceEffect: VoiceEffect
  /** Noise reduction (round 3, §12). */
  noiseReduction: boolean
  /** Duck under voiceover/detached tracks (round 4, item 6). */
  ducking: boolean
  /** Volume keyframes, t = seconds from track start (round 4, item 44). */
  volumeKeyframes: { t: number; volume: number }[]
  /** Standalone audio-track speed, 0.5..2, default 1 (round 4, item 42). */
  speed: number
  /** Normalise to peak 0 dBFS (max boost 6 dB) (round 4, item 41). */
  normalize: boolean
  /** Beat times in seconds from track start, from detectBeats (round 4, item 7). */
  beats: number[]
  /** SFX category label, only for kind 'sfx' (round 4, §6). */
  category?: string
  /** Muted (round 4, item 22). */
  muted: boolean
  /** Locked against timeline edits (round 4, item 22). */
  locked: boolean
  /** Solo — when any track is solo, non-solo tracks are silent (round 4, item 22). */
  solo: boolean
  /** Crossfade into the next overlapping music track, seconds (round 5, item 36). */
  crossfadeSeconds?: number
  /** SFX speed multiplier, 0.5..2 (round 5, item 41). */
  sfxRate?: number
  /** SFX pitch shift in semitones, -12..12 (round 5, item 41). A media
   * element has no independent pitch control, so this is folded into
   * the playback rate (see `sfxPlaybackRate`) — pitch and speed move
   * together, exactly like the voice effects. */
  sfxPitch?: number
}

/** Canvas background behind a fitted video (round 4, item 3/56). */
export type CanvasBgMode = 'black' | 'blur' | 'color' | 'image'

export interface CanvasBackground {
  mode: CanvasBgMode
  color: string
}

export const DEFAULT_CANVAS_BG: CanvasBackground = { mode: 'black', color: '#000000' }

/** Auto-reframe mode (round 4, item 12): 'off' | 'center' | 'face'. */
export type ReframeMode = 'off' | 'center' | 'face'

/** Split-screen layout (round 4, item 28): first two segments side by side / stacked. */
export type SplitScreenMode = 'none' | 'side' | 'top'

export interface EditorEdit {
  version: 1
  segments: VideoSegment[]
  texts: TextOverlay[]
  stickers: StickerOverlay[]
  pips: PipOverlay[]
  /** Second overlay video track (round 3, §5). */
  pips2: PipOverlay[]
  music: MusicTrack[]
  ratio: RatioId
  /** Canvas background (round 4, item 3/56). */
  canvasBg: CanvasBackground
  /** Safe-zone guides toggle — preview only, never affects export (round 4, item 55). */
  safeZones: boolean
  /** Preview-only loop region, seconds (round 4, item 23). */
  loopStart: number | null
  loopEnd: number | null
  /** Timeline markers (round 4, item 21). */
  markers: { id: string; time: number; label: string }[]
  /** Shape overlays (round 4, item 49). */
  shapes: ShapeOverlay[]
  /** Split-screen layout (round 4, item 28). */
  splitScreen: SplitScreenMode
  /** Auto-reframe mode (round 4, item 12). */
  reframeMode: ReframeMode
  /** Adjustment layers (round 5, item 4). */
  adjustmentLayers: AdjustmentLayer[]
  /** Multi-cam angles (round 5, item 12). */
  camAngles: CamAngles
  /** Project colour grade: LUT + curves + HSL (round 5, items 5/18/19). */
  grade: ColourGradeSettings
  /** Custom .cube LUTs imported by the user (round 5, item 5). */
  customLuts: CustomLut[]
  /** Audio mastering (round 5, item 6). */
  mastering: MasteringSettings
  /** Ducking profile (round 5, item 37). */
  duckingProfile: DuckingProfileId
  /** Safe-area guide preset (round 5, item 56); null = none. */
  safeAreaPreset: SafeAreaPlatform | null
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
    color: { ...DEFAULT_COLOR_ADJUST },
    reversed: false,
    removeBackground: false,
    bgMode: 'off',
    bgColor: '#000000',
    effectIntensity: 1,
    filterIntensity: 1,
    crop: { ...DEFAULT_SEGMENT_CROP },
    fineRotate: 0,
    keyframes: [],
    kenBurns: 'none',
    vignette: 0,
    grain: 0,
    stabilize: false,
    velocityCurve: null,
    advancedMask: null,
    bgImageId: null,
    nested: null,
    note: '',
  }
}

export function blankEdit(sourceDuration: number): EditorEdit {
  return {
    version: 1,
    segments: [newSegment(0, sourceDuration)],
    texts: [],
    stickers: [],
    pips: [],
    pips2: [],
    music: [],
    ratio: 'original',
    canvasBg: { ...DEFAULT_CANVAS_BG },
    safeZones: false,
    loopStart: null,
    loopEnd: null,
    markers: [],
    shapes: [],
    splitScreen: 'none',
    reframeMode: 'off',
    adjustmentLayers: [],
    camAngles: { switches: [] },
    grade: {},
    customLuts: [],
    mastering: { ...DEFAULT_MASTERING_SETTINGS },
    duckingProfile: 'voiceover',
    safeAreaPreset: null,
  }
}

/** Factories with every round-4 default filled in (round 4, §1). */
export function newTextOverlay(text: string, start: number, duration: number): TextOverlay {
  return {
    id: newId(),
    text,
    start,
    duration,
    x: 0.5,
    y: 0.5,
    size: 0.06,
    color: '#ffffff',
    bold: true,
    animation: 'none',
    style: 'plain',
    blend: 'normal',
    font: 'system',
    mask: 'none',
    keyframes: [],
    strokeWidth: 0.08,
    shadow: 0,
    letterSpacing: 0,
    align: 'center',
    lineHeight: 1.15,
    curve: 'none',
    bgShape: 'none',
    textEffect: 'none',
    outlineGradient: null,
    extrudeDepth: 4,
    advancedMask: null,
  }
}

export function newStickerOverlay(glyph: string, start: number, duration: number): StickerOverlay {
  return {
    id: newId(),
    glyph,
    start,
    duration,
    x: 0.5,
    y: 0.5,
    scale: 1,
    opacity: 1,
    blend: 'normal',
    mask: 'none',
    keyframes: [],
    animation: 'none',
    followTextId: null,
    advancedMask: null,
  }
}

export function newShapeOverlay(kind: ShapeKind, start: number, duration: number): ShapeOverlay {
  return {
    id: newId(),
    kind,
    start,
    duration,
    x: 0.3,
    y: 0.3,
    w: 0.4,
    h: 0.2,
    fill: '#facc15',
    stroke: '#000000',
    strokeWidth: 2,
    opacity: 1,
    blend: 'normal',
    mask: 'none',
    keyframes: [],
  }
}

export function newMusicTrack(
  name: string,
  start: number,
  duration: number,
  kind: MusicKind = 'music',
): MusicTrack {
  return {
    id: newId(),
    name,
    start,
    duration,
    sourceOffset: 0,
    volume: 1,
    kind,
    fadeIn: 0,
    fadeOut: 0,
    voiceEffect: 'none',
    noiseReduction: false,
    ducking: false,
    volumeKeyframes: [],
    speed: 1,
    normalize: false,
    beats: [],
    muted: false,
    locked: false,
    solo: false,
    crossfadeSeconds: 0,
    sfxRate: 1,
    sfxPitch: 0,
  }
}

export function isFrozenSegment(seg: VideoSegment): boolean {
  return (seg.freezeSeconds ?? 0) > 0
}

/** Average effective speed over the segment (frozen segments are 0). */
export function segmentAverageSpeed(seg: VideoSegment): number {
  if (isFrozenSegment(seg)) return 0
  const curve = normaliseVelocityCurve(seg.velocityCurve)
  if (curve) return seg.speed * velocityAverageMultiplier(curve)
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
  const curve = normaliseVelocityCurve(seg.velocityCurve)
  if (curve) return seg.speed * velocityMultiplierAt(curve, pos / len)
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

/** Source time at a timeline position inside the segment (forward math). */
function segmentSourceAtForward(seg: VideoSegment, posInSegSeconds: number): number {
  const len = segmentTimelineLength(seg)
  if (len <= 0) return seg.sourceStart
  const pos = Math.max(0, Math.min(len, posInSegSeconds))
  const curve = normaliseVelocityCurve(seg.velocityCurve)
  if (curve) {
    return (
      seg.sourceStart +
      velocitySourceOffset(curve, seg.speed, seg.sourceEnd - seg.sourceStart, pos, len)
    )
  }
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
 * Source time at a timeline position inside the segment. When `reversed`,
 * returns `sourceEnd - forwardOffset(pos)` where `forwardOffset(pos)` is
 * the offset the non-reversed math would return for `pos`. Frozen
 * segments ignore `reversed`.
 */
export function segmentSourceAt(seg: VideoSegment, posInSegSeconds: number): number {
  if (isFrozenSegment(seg)) return seg.sourceStart
  if (!seg.reversed) return segmentSourceAtForward(seg, posInSegSeconds)
  const forward = segmentSourceAtForward(seg, posInSegSeconds)
  return seg.sourceEnd - (forward - seg.sourceStart)
}

/** Timeline position for a source offset from sourceStart (forward math). */
function segmentPosFromSourceForward(seg: VideoSegment, sourceOffsetSeconds: number): number {
  const len = segmentTimelineLength(seg)
  if (len <= 0 || seg.speed <= 0) return 0
  const offset = Math.max(0, sourceOffsetSeconds)
  const curve = normaliseVelocityCurve(seg.velocityCurve)
  if (curve) {
    return velocityPosFromSource(curve, seg.speed, seg.sourceEnd - seg.sourceStart, offset, len)
  }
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

/**
 * Inverse of segmentSourceAt: timeline position inside the segment for
 * a source offset from sourceStart, clamped to [0, len]. When `reversed`,
 * the offset is mirrored — the timeline position for source time
 * `sourceStart + offset` is the position the non-reversed math returns
 * for `(sourceEnd - sourceStart) - offset`.
 */
export function segmentPosFromSource(seg: VideoSegment, sourceOffsetSeconds: number): number {
  if (isFrozenSegment(seg)) return 0
  if (!seg.reversed) return segmentPosFromSourceForward(seg, sourceOffsetSeconds)
  const span = seg.sourceEnd - seg.sourceStart
  return segmentPosFromSourceForward(seg, span - sourceOffsetSeconds)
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

/**
 * Drop segments whose timeline length is < 0.05 s, keeping at least one
 * segment (if all are tiny, keep the longest). Returns a new edit.
 */
export function pruneZeroLengthSegments(edit: EditorEdit): EditorEdit {
  const kept = edit.segments.filter((s) => segmentTimelineLength(s) >= 0.05)
  if (kept.length === edit.segments.length) return edit
  if (kept.length > 0) return { ...edit, segments: kept }
  if (edit.segments.length === 0) return edit
  let longest = edit.segments[0]
  for (const s of edit.segments) {
    if (segmentTimelineLength(s) > segmentTimelineLength(longest)) longest = s
  }
  return { ...edit, segments: [longest] }
}

/** Deep-copy a segment with a fresh id (round 4, item 20 copy/paste). */
export function cloneSegment(seg: VideoSegment): VideoSegment {
  return {
    ...JSON.parse(JSON.stringify(seg)) as VideoSegment,
    id: newId(),
  }
}

/**
 * Split the segment under `timelineSeconds` into two at that point
 * (round 4, item 7 "Cut on beats" + split at playhead). The split is
 * at a SOURCE boundary so both halves keep their speed/curve: the
 * source time at the cut is computed from the segment's own math.
 * No-op (edit unchanged) when the time is not strictly inside a segment.
 */
export function splitSegmentAt(edit: EditorEdit, timelineSeconds: number): EditorEdit {
  const idx = edit.segments.findIndex((_, i) => {
    const start = segmentTimelineStart(edit, i)
    const len = segmentTimelineLength(edit.segments[i])
    return timelineSeconds > start + 0.01 && timelineSeconds < start + len - 0.01
  })
  if (idx < 0) return edit
  const seg = edit.segments[idx]
  const start = segmentTimelineStart(edit, idx)
  const posInSeg = timelineSeconds - start
  const cutSource = segmentSourceAt(seg, posInSeg)
  if (seg.reversed) {
    // Reversed: the first half (earlier on the timeline) plays the
    // LATER source range, so the halves swap source order.
    const first: VideoSegment = { ...cloneSegment(seg), sourceStart: cutSource, sourceEnd: seg.sourceEnd }
    const second: VideoSegment = { ...cloneSegment(seg), sourceStart: seg.sourceStart, sourceEnd: cutSource }
    const segments = [...edit.segments]
    segments.splice(idx, 1, first, second)
    return { ...edit, segments }
  }
  const first: VideoSegment = { ...cloneSegment(seg), sourceStart: seg.sourceStart, sourceEnd: cutSource }
  const second: VideoSegment = { ...cloneSegment(seg), sourceStart: cutSource, sourceEnd: seg.sourceEnd }
  const segments = [...edit.segments]
  segments.splice(idx, 1, first, second)
  return { ...edit, segments }
}

/** Split at every time in `times` (sorted, de-duplicated) — "Cut on beats". */
export function splitAtTimes(edit: EditorEdit, times: number[]): EditorEdit {
  const sorted = [...times].sort((a, b) => a - b)
  let out = edit
  for (const t of sorted) out = splitSegmentAt(out, t)
  return out
}

/**
 * Merge segment `index` with the next one (round 4, item 19). Only
 * merges when the two pieces are contiguous in the source (second
 * starts where the first ends, same speed/curve/reversed state);
 * otherwise returns the edit unchanged. Frozen pieces never merge.
 */
export function mergeSegmentsAt(edit: EditorEdit, index: number): EditorEdit {
  const a = edit.segments[index]
  const b = edit.segments[index + 1]
  if (!a || !b) return edit
  if (isFrozenSegment(a) || isFrozenSegment(b)) return edit
  if (a.reversed !== b.reversed || a.speed !== b.speed || a.speedCurve !== b.speedCurve) return edit
  if (Math.abs(b.sourceStart - a.sourceEnd) > 0.05 && !(a.reversed && Math.abs(a.sourceStart - b.sourceEnd) <= 0.05)) {
    return edit
  }
  const merged: VideoSegment = {
    ...cloneSegment(a),
    sourceStart: a.reversed ? b.sourceStart : a.sourceStart,
    sourceEnd: a.reversed ? a.sourceEnd : b.sourceEnd,
  }
  const segments = [...edit.segments]
  segments.splice(index, 2, merged)
  return { ...edit, segments }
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

// ---------------------------------------------------------------------------
// Round 5 helpers (items 11, 12, 14, 38, 42–45, 47–48)
// ---------------------------------------------------------------------------

/** Active camera angle at a timeline time ('a' when no switches). */
export function camAngleAt(edit: EditorEdit, timelineSeconds: number): 'a' | 'b' {
  const switches = [...(edit.camAngles?.switches ?? [])].sort((a, b) => a.t - b.t)
  let angle: 'a' | 'b' = 'a'
  for (const s of switches) {
    if (timelineSeconds >= s.t) angle = s.angle
    else break
  }
  return angle
}

/** Set (or replace) the camera angle at `timelineSeconds` (new edit). */
export function switchCamAngle(edit: EditorEdit, timelineSeconds: number, angle: 'a' | 'b'): EditorEdit {
  const switches = [...(edit.camAngles?.switches ?? [])]
  const existing = switches.findIndex((s) => Math.abs(s.t - timelineSeconds) < 0.05)
  if (existing >= 0) switches[existing] = { t: timelineSeconds, angle }
  else switches.push({ t: Math.round(timelineSeconds * 100) / 100, angle })
  switches.sort((a, b) => a.t - b.t)
  return { ...edit, camAngles: { ...(edit.camAngles ?? { switches: [] }), switches } }
}

/**
 * Flatten nested sequences (round 5, item 11): a segment carrying a
 * nested edit is replaced by that edit's segments, with the nested
 * texts/music offset to the nested segment's timeline start. Max
 * depth 1 — a nested segment inside a nested edit is flattened
 * without its own nesting (`droppedNested` counts those). Plain JSON
 * cannot hold a reference cycle, so depth-1 is also the cycle guard.
 */
export function flattenEdit(edit: EditorEdit): {
  edit: EditorEdit
  flattened: boolean
  droppedNested: number
} {
  let flattened = false
  let droppedNested = 0
  const segments: VideoSegment[] = []
  const texts = [...edit.texts]
  const music = [...edit.music]
  let timelinePos = 0
  for (const seg of edit.segments) {
    const nested = seg.nested
    if (nested && Array.isArray(nested.segments) && nested.segments.length > 0) {
      flattened = true
      const nestedStart = timelinePos
      for (const inner of nested.segments) {
        const copy = cloneSegment(inner)
        if (copy.nested) {
          copy.nested = null
          droppedNested++
        }
        segments.push(copy)
        timelinePos += segmentTimelineLength(copy)
      }
      for (const t of nested.texts ?? []) {
        texts.push({ ...t, id: newId(), start: t.start + nestedStart })
      }
      for (const m of nested.music ?? []) {
        music.push({ ...m, id: newId(), start: m.start + nestedStart })
      }
    } else {
      if (nested) droppedNested++
      segments.push(seg)
      timelinePos += segmentTimelineLength(seg)
    }
  }
  if (!flattened && droppedNested === 0) return { edit, flattened: false, droppedNested: 0 }
  return { edit: { ...edit, segments, texts, music }, flattened, droppedNested }
}

/**
 * Beat-synced transitions (round 5, item 38): split at every beat
 * time, then put `transition` on each piece that starts on a beat.
 * Beats come from `detectBeats` (editor-beats.ts).
 */
export function placeTransitionsOnBeats(
  edit: EditorEdit,
  beats: number[],
  type: TransitionType = 'dissolve',
  duration = 0.5,
): EditorEdit {
  const split = splitAtTimes(edit, beats)
  const starts: number[] = []
  let t = 0
  for (const seg of split.segments) {
    starts.push(t)
    t += segmentTimelineLength(seg)
  }
  return {
    ...split,
    segments: split.segments.map((seg, i) => {
      if (i === 0) return seg
      const onBeat = beats.some((b) => Math.abs(b - starts[i]) < 0.05)
      return onBeat ? { ...seg, transition: { type, duration } } : seg
    }),
  }
}

/**
 * Delete a time range from the edit (transcript cuts, silence cuts):
 * split at both edges, drop the segments fully inside the range.
 * Returns a new edit; no-op when the range is empty or outside.
 */
export function deleteTimeRange(edit: EditorEdit, start: number, end: number): EditorEdit {
  if (end <= start) return edit
  const total = editDuration(edit)
  const s = Math.max(0, start)
  const e = Math.min(total, end)
  if (s >= e) return edit
  const split = splitAtTimes(edit, [s, e])
  const segments: VideoSegment[] = []
  let t = 0
  for (const seg of split.segments) {
    const len = segmentTimelineLength(seg)
    const segStart = t
    const segEnd = t + len
    t = segEnd
    // Keep pieces that lie (even partly) outside the range.
    if (segEnd <= s + 0.01 || segStart >= e - 0.01) segments.push(seg)
  }
  if (segments.length === 0) return edit
  if (segments.length === split.segments.length) return edit
  return { ...split, segments }
}

/**
 * One-tap Auto Edit (round 5, item 14, engine side): cut the given
 * silence ranges, place transitions on the given beats, add caption
 * overlays, and apply a reframe crop to every segment. Each input is
 * optional — pass only what the AI tab computed. Returns a new edit.
 */
export function buildAutoEdit(
  edit: EditorEdit,
  options: {
    silenceRanges?: { start: number; end: number }[]
    beats?: number[]
    transitionType?: TransitionType
    captions?: CaptionSegment[]
    captionPreset?: 'tiktok' | 'youtube' | 'netflix' | 'minimal'
    reframeCrop?: { x: number; y: number; w: number; h: number }
  },
): EditorEdit {
  let out = edit
  // Cut silences last-to-first so earlier times stay valid.
  const ranges = [...(options.silenceRanges ?? [])].sort((a, b) => b.start - a.start)
  for (const r of ranges) out = deleteTimeRange(out, r.start, r.end)
  if (options.beats && options.beats.length > 0) {
    out = placeTransitionsOnBeats(out, options.beats, options.transitionType ?? 'dissolve', 0.5)
  }
  if (options.captions && options.captions.length > 0) {
    const overlays = captionSegmentsToOverlays(options.captions, options.captionPreset ?? 'tiktok')
    out = {
      ...out,
      texts: [
        ...out.texts,
        ...overlays.map((o) => ({
          ...o,
          id: newId(),
          keyframes: [],
          mask: 'none' as const,
          textEffect: 'none' as const,
          outlineGradient: null,
          extrudeDepth: 4,
          advancedMask: null,
        })),
      ],
    }
  }
  if (options.reframeCrop) {
    const crop = options.reframeCrop
    out = {
      ...out,
      segments: out.segments.map((seg) => ({ ...seg, crop: { ...crop } })),
    }
  }
  return out
}

/** All segment ids (round 5, item 48 — select all). */
export function selectAllSegmentIds(edit: EditorEdit): string[] {
  return edit.segments.map((s) => s.id)
}

/** Invert a selection: every segment id NOT in `selectedIds` (item 48). */
export function invertSelectionIds(edit: EditorEdit, selectedIds: string[]): string[] {
  const selected = new Set(selectedIds)
  return edit.segments.filter((s) => !selected.has(s.id)).map((s) => s.id)
}

/** Preview playback speeds (round 5, item 43). */
export const PREVIEW_SPEEDS = [0.25, 0.5, 1, 2]

/** Timeline zoom presets (round 5, item 42): px per second, 'fit' = auto. */
export const TIMELINE_ZOOM_PRESETS: { id: string; label: string; pxPerSecond: number | null }[] = [
  { id: 'fit', label: 'Fit', pxPerSecond: null },
  { id: '1x', label: '1x', pxPerSecond: 60 },
  { id: '2x', label: '2x', pxPerSecond: 120 },
  { id: '4x', label: '4x', pxPerSecond: 240 },
]

/** Timecode HH:MM:SS:FF (round 5, item 45). */
export function formatTimecode(seconds: number, fps = 30): string {
  const total = Math.max(0, seconds)
  const frames = Math.floor((total % 1) * fps)
  const s = Math.floor(total) % 60
  const m = Math.floor(total / 60) % 60
  const h = Math.floor(total / 3600)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${pad(h)}:${pad(m)}:${pad(s)}:${pad(frames)}`
}

/** One frame step from `seconds` (round 5, item 44): +1 or −1 frame, clamped at 0. */
export function frameStepTime(seconds: number, fps: number, direction: 1 | -1): number {
  const f = Math.max(1, fps)
  return Math.max(0, seconds + direction / f)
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

/** Volume-keyframe factor at a local time (before the first = first value, after the last = last value). */
export function musicKeyframeFactor(track: MusicTrack, localSeconds: number): number {
  const keys = [...(track.volumeKeyframes ?? [])].sort((a, b) => a.t - b.t)
  if (keys.length === 0) return 1
  if (localSeconds <= keys[0].t) return keys[0].volume
  for (let i = 0; i < keys.length - 1; i += 1) {
    const a = keys[i]
    const b = keys[i + 1]
    if (localSeconds <= b.t) {
      if (b.t <= a.t) return b.volume
      return a.volume + ((b.volume - a.volume) * (localSeconds - a.t)) / (b.t - a.t)
    }
  }
  return keys[keys.length - 1].volume
}

/**
 * Full per-track gain at a local time (round 4, §1): volume * fades *
 * volume keyframes. Ducking is NOT included — the caller applies
 * `duckFactorAt`, which needs the other tracks.
 */
export function musicVolumeAt(track: MusicTrack, localSeconds: number): number {
  if (track.muted) return 0
  return (
    (track.volume ?? 1) *
    musicFadeFactor(track, localSeconds) *
    musicKeyframeFactor(track, localSeconds)
  )
}

/**
 * Duck factor at a timeline position (round 4, item 6; round 5,
 * item 37 profiles): 1 when no voiceover/detached track is sounding
 * at `timelineSeconds`, otherwise the active profile's depth
 * (voiceover 0.25, music 0.5, podcast 0.15). A track with
 * `ducking: false` is never ducked (returns 1). The caller lerps
 * toward this target (0.2/frame) so the gain never pumps.
 */
export function duckFactorAt(edit: EditorEdit, timelineSeconds: number, selfId: string): number {
  const self = edit.music.find((m) => m.id === selfId)
  if (!self || !self.ducking) return 1
  const voiceSounding = edit.music.some(
    (m) =>
      m.id !== selfId &&
      (m.kind === 'voiceover' || m.kind === 'detached') &&
      !m.muted &&
      timelineSeconds >= m.start &&
      timelineSeconds < m.start + m.duration,
  )
  if (!voiceSounding) return 1
  const profile = DUCKING_PROFILES[edit.duckingProfile ?? 'voiceover'] ?? DUCKING_PROFILES.voiceover
  return profile.depth
}

/**
 * Audio crossfade factor (round 5, item 36): 1 when the track is not
 * overlapping a neighbour, ramping down into the next overlapping
 * music track's start and ramping up from the previous overlapping
 * track. `localSeconds` is time from the track's own start.
 */
export function crossfadeFactor(track: MusicTrack, edit: EditorEdit, localSeconds: number): number {
  const cf = Math.max(0, track.crossfadeSeconds ?? 0)
  if (cf <= 0) return 1
  const timelinePos = track.start + localSeconds
  const trackEnd = track.start + track.duration
  let factor = 1
  // Fade OUT into the next overlapping music track.
  const next = edit.music
    .filter((m) => m.id !== track.id && m.kind === 'music' && !m.muted)
    .filter((m) => m.start > track.start && m.start < trackEnd)
    .sort((a, b) => a.start - b.start)[0]
  if (next && timelinePos >= next.start && timelinePos < next.start + cf) {
    factor = Math.min(factor, 1 - (timelinePos - next.start) / cf)
  }
  // Fade IN from the previous overlapping music track.
  const prev = edit.music
    .filter((m) => m.id !== track.id && m.kind === 'music' && !m.muted)
    .filter((m) => m.start < track.start && m.start + m.duration > track.start)
    .sort((a, b) => b.start - a.start)[0]
  if (prev && localSeconds >= 0 && localSeconds < cf) {
    factor = Math.min(factor, Math.max(0, localSeconds / cf))
  }
  return Math.max(0, Math.min(1, factor))
}

/**
 * Effective playback rate for an SFX track (round 5, item 41):
 * audio speed × voice effect × SFX rate × pitch factor (2^(semitones/12)).
 * A media element has no independent pitch control (preservesPitch is
 * false in the export), so pitch and speed move together — the pitch
 * control IS a rate change, exactly like the voice effects.
 */
export function sfxPlaybackRate(track: MusicTrack): number {
  const base = (track.speed ?? 1) * voiceEffectRate(track.voiceEffect)
  const rate = track.sfxRate ?? 1
  const pitch = track.sfxPitch ?? 0
  return base * rate * Math.pow(2, pitch / 12)
}

/**
 * Snap a timeline time to the nearest snap point (playhead / segment
 * edges / beat markers) when within `snapPx` pixels at `pxPerSecond`
 * (round 4, item 2). Returns the time unchanged when nothing is close.
 */
export function snapTimeToPoints(
  time: number,
  points: number[],
  pxPerSecond: number,
  snapPx = 8,
): number {
  if (pxPerSecond <= 0) return time
  const threshold = snapPx / pxPerSecond
  let best = time
  let bestDist = threshold
  for (const p of points) {
    const d = Math.abs(p - time)
    if (d < bestDist) {
      bestDist = d
      best = p
    }
  }
  return best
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

/** Visual state of a sticker overlay: keyframe interpolation + loop animation (round 4, item 50). */
export function stickerVisualState(
  overlay: StickerOverlay,
  localSeconds: number,
): { x: number; y: number; scale: number; opacity: number; rotation: number } {
  const dur = Math.max(0.1, overlay.duration)
  const t01 = Math.max(0, Math.min(1, localSeconds / dur))
  const base = interpolateKeyframes(overlay.keyframes ?? [], t01, {
    x: overlay.x,
    y: overlay.y,
    scale: overlay.scale,
    opacity: overlay.opacity ?? 1,
  })
  const local = Math.max(0, localSeconds)
  let { x, y, scale } = base
  let rotation = 0
  switch (overlay.animation ?? 'none') {
    case 'pulse':
      scale *= 1 + 0.12 * Math.sin((local * 2 * Math.PI) / 0.8)
      break
    case 'spin':
      rotation = (local * 360) / 2
      break
    case 'bounce':
      y -= 0.03 * Math.abs(Math.sin((local * 2 * Math.PI) / 0.6))
      break
    case 'none':
    default:
      break
  }
  return { x, y, scale, opacity: base.opacity, rotation }
}

/**
 * Visual state of a PIP overlay (round 5, item 1 — motion tracking).
 * Keyframes, when present, are CENTRE positions (the point the PIP
 * follows); the base x/y is the top-left corner. `centered` tells the
 * caller which anchor the returned x/y uses, so preview and export
 * can both place the PIP the same way.
 */
export function pipVisualState(
  pip: PipOverlay,
  localSeconds: number,
): { x: number; y: number; opacity: number; centered: boolean } {
  const dur = Math.max(0.1, pip.duration)
  const t01 = Math.max(0, Math.min(1, localSeconds / dur))
  const keys = pip.keyframes ?? []
  const vs = interpolateKeyframes(keys, t01, {
    x: pip.x,
    y: pip.y,
    scale: 1,
    opacity: pip.opacity ?? 1,
  })
  return { x: vs.x, y: vs.y, opacity: vs.opacity, centered: keys.length > 0 }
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
    '16:9': 16 / 9,
    '3:4': 3 / 4,
    '2:3': 2 / 3,
    '21:9': 21 / 9,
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

const NEW_EFFECTS: EffectId[] = [
  'none', 'fade-in', 'fade-out', 'fade-in-out', 'zoom-in', 'shake', 'glitch',
  'blur-soft', 'pixelate', 'vhs', 'light-leak', 'old-film',
]

const TRANSITION_TYPES: TransitionType[] = [
  'none', 'fade', 'dissolve', 'slide', 'zoom', 'wipe', 'zoom-out', 'spin', 'glitch',
  'push', 'iris', 'flash', 'cross-zoom',
]

const KEN_BURNS_VALUES = ['none', 'in', 'out'] as const

function migrateCrop(value: unknown): SegmentCrop {
  const v = (value ?? {}) as Partial<SegmentCrop>
  const num = (n: unknown, d: number): number => (typeof n === 'number' && Number.isFinite(n) ? n : d)
  const crop: SegmentCrop = {
    x: Math.max(0, Math.min(1, num(v.x, 0))),
    y: Math.max(0, Math.min(1, num(v.y, 0))),
    w: Math.max(0.05, Math.min(1, num(v.w, 1))),
    h: Math.max(0.05, Math.min(1, num(v.h, 1))),
  }
  if (crop.x + crop.w > 1) crop.w = 1 - crop.x
  if (crop.y + crop.h > 1) crop.h = 1 - crop.y
  return crop
}

function migrateVideoKeyframes(value: unknown): VideoKeyframe[] {
  if (!Array.isArray(value)) return []
  return value
    .filter((k): k is VideoKeyframe => !!k && typeof k === 'object')
    .map((k) => ({
      t: typeof k.t === 'number' ? Math.max(0, Math.min(1, k.t)) : 0,
      x: typeof k.x === 'number' ? k.x : 0,
      y: typeof k.y === 'number' ? k.y : 0,
      scale: typeof k.scale === 'number' && k.scale > 0 ? k.scale : 1,
      opacity: typeof k.opacity === 'number' ? Math.max(0, Math.min(1, k.opacity)) : 1,
      rotate: typeof k.rotate === 'number' ? k.rotate : 0,
    }))
    .sort((a, b) => a.t - b.t)
}

function migrateColorAdjust(value: unknown): ColorAdjust {
  const v = (value ?? {}) as Partial<ColorAdjust>
  return {
    brightness: typeof v.brightness === 'number' ? v.brightness : DEFAULT_COLOR_ADJUST.brightness,
    contrast: typeof v.contrast === 'number' ? v.contrast : DEFAULT_COLOR_ADJUST.contrast,
    saturation: typeof v.saturation === 'number' ? v.saturation : DEFAULT_COLOR_ADJUST.saturation,
    warmth: typeof v.warmth === 'number' ? v.warmth : DEFAULT_COLOR_ADJUST.warmth,
    sharpness: typeof v.sharpness === 'number' ? v.sharpness : DEFAULT_COLOR_ADJUST.sharpness,
  }
}

function migrateChromaKey(value: unknown): ChromaKey {
  const v = (value ?? {}) as Partial<ChromaKey>
  return {
    enabled: typeof v.enabled === 'boolean' ? v.enabled : DEFAULT_CHROMA_KEY.enabled,
    color: typeof v.color === 'string' && v.color.length > 0 ? v.color : DEFAULT_CHROMA_KEY.color,
    tolerance: typeof v.tolerance === 'number' ? v.tolerance : DEFAULT_CHROMA_KEY.tolerance,
    spill: typeof v.spill === 'number' ? Math.max(0, Math.min(1, v.spill)) : DEFAULT_CHROMA_KEY.spill,
    feather: typeof v.feather === 'number' ? Math.max(0.01, Math.min(1, v.feather)) : DEFAULT_CHROMA_KEY.feather,
  }
}

const MASK_IDS: MaskId[] = ['none', 'circle', 'rect', 'gradient']

function migrateMask(value: unknown): MaskId {
  return MASK_IDS.includes(value as MaskId) ? (value as MaskId) : 'none'
}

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
  if (!Array.isArray(edit.pips2)) edit.pips2 = []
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
      if (!seg.transition.type || !TRANSITION_TYPES.includes(seg.transition.type)) {
        seg.transition.type = 'none'
      }
      if (typeof seg.transition.duration !== 'number' || seg.transition.duration <= 0) {
        seg.transition.duration = 0.5
      }
    }
    if (!seg.speedCurve) seg.speedCurve = 'constant'
    if (typeof seg.freezeSeconds !== 'number') seg.freezeSeconds = 0
    if (typeof seg.speed !== 'number' || seg.speed <= 0) seg.speed = 1
    if (typeof seg.volume !== 'number') seg.volume = 1
    seg.color = migrateColorAdjust(seg.color)
    if (typeof seg.reversed !== 'boolean') seg.reversed = false
    if (typeof seg.removeBackground !== 'boolean') seg.removeBackground = false
    if (seg.bgMode !== 'cutout' && seg.bgMode !== 'color') seg.bgMode = 'off'
    if (typeof seg.bgColor !== 'string' || seg.bgColor.length === 0) seg.bgColor = '#000000'
    // Round 4, §1: every new segment field gets its default.
    if (typeof seg.effectIntensity !== 'number') seg.effectIntensity = 1
    seg.effectIntensity = Math.max(0, Math.min(1, seg.effectIntensity))
    if (typeof seg.filterIntensity !== 'number') seg.filterIntensity = 1
    seg.filterIntensity = Math.max(0, Math.min(1, seg.filterIntensity))
    seg.crop = migrateCrop(seg.crop)
    if (typeof seg.fineRotate !== 'number') seg.fineRotate = 0
    seg.fineRotate = Math.max(-45, Math.min(45, seg.fineRotate))
    seg.keyframes = migrateVideoKeyframes(seg.keyframes)
    if (!KEN_BURNS_VALUES.includes(seg.kenBurns as (typeof KEN_BURNS_VALUES)[number])) seg.kenBurns = 'none'
    if (typeof seg.vignette !== 'number') seg.vignette = 0
    seg.vignette = Math.max(0, Math.min(1, seg.vignette))
    if (typeof seg.grain !== 'number') seg.grain = 0
    seg.grain = Math.max(0, Math.min(1, seg.grain))
    if (typeof seg.stabilize !== 'boolean') seg.stabilize = false
    // Round 5, §17: new segment fields.
    if (seg.velocityCurve !== undefined && seg.velocityCurve !== null) {
      const norm = normaliseVelocityCurve(seg.velocityCurve)
      seg.velocityCurve = norm
    }
    if (seg.advancedMask !== undefined && seg.advancedMask !== null) {
      if (!Array.isArray(seg.advancedMask.points) || seg.advancedMask.points.length < 3) {
        seg.advancedMask = null
      }
    }
    if (seg.bgImageId !== undefined && typeof seg.bgImageId !== 'string') seg.bgImageId = null
    if (seg.nested !== undefined && seg.nested !== null) {
      // Nested edits migrate too, but only one level deep — a nested
      // segment inside a nested edit loses its own nesting.
      const inner = migrateEdit(seg.nested as EditorEdit)
      for (const innerSeg of inner.segments) innerSeg.nested = null
      seg.nested = inner
    }
    if (typeof seg.note !== 'string') seg.note = ''
  }
  for (const text of edit.texts) {
    if (!text.animation) text.animation = 'none'
    if (!text.style) text.style = 'plain'
    if (!text.blend) text.blend = 'normal'
    if (!Array.isArray(text.keyframes)) text.keyframes = []
    if (!TEXT_FONTS.some((f) => f.id === text.font)) text.font = 'system'
    text.mask = migrateMask(text.mask)
    // Round 4, §1: new text controls.
    if (typeof text.strokeWidth !== 'number') text.strokeWidth = 0.08
    if (typeof text.shadow !== 'number') text.shadow = 0
    if (typeof text.letterSpacing !== 'number') text.letterSpacing = 0
    if (text.align !== 'left' && text.align !== 'right') text.align = 'center'
    if (typeof text.lineHeight !== 'number') text.lineHeight = 1.15
    text.lineHeight = Math.max(0.9, Math.min(2, text.lineHeight))
    if (text.curve !== 'arc') text.curve = 'none'
    if (!['none', 'rounded', 'badge', 'underline'].includes(text.bgShape ?? 'none')) text.bgShape = 'none'
    if (text.customFontFamily !== undefined && typeof text.customFontFamily !== 'string') delete text.customFontFamily
    if (text.ttsVoice !== undefined && typeof text.ttsVoice !== 'string') delete text.ttsVoice
    if (text.ttsAudioId !== undefined && typeof text.ttsAudioId !== 'string') delete text.ttsAudioId
    if (text.words !== undefined && !Array.isArray(text.words)) delete text.words
    // Round 5, §17: new text fields.
    if (!TEXT_EFFECTS.some((e) => e.id === text.textEffect)) text.textEffect = 'none'
    if (text.outlineGradient !== undefined && text.outlineGradient !== null) {
      if (
        typeof text.outlineGradient.from !== 'string' ||
        typeof text.outlineGradient.to !== 'string'
      ) {
        text.outlineGradient = null
      }
    }
    if (typeof text.extrudeDepth !== 'number') text.extrudeDepth = 4
    text.extrudeDepth = Math.max(0, Math.min(24, text.extrudeDepth))
    if (text.advancedMask !== undefined && text.advancedMask !== null) {
      if (!Array.isArray(text.advancedMask.points) || text.advancedMask.points.length < 3) {
        text.advancedMask = null
      }
    }
    if (text.blend && !BLEND_MODES.some((b) => b.id === text.blend)) text.blend = 'normal'
  }
  for (const sticker of edit.stickers) {
    if (typeof sticker.opacity !== 'number') sticker.opacity = 1
    if (!sticker.blend) sticker.blend = 'normal'
    if (!Array.isArray(sticker.keyframes)) sticker.keyframes = []
    sticker.mask = migrateMask(sticker.mask)
    if (!STICKER_ANIMATIONS.some((a) => a.id === sticker.animation)) sticker.animation = 'none'
    // Round 5, §17: follow-text + advanced mask + extended blends.
    if (sticker.followTextId !== undefined && typeof sticker.followTextId !== 'string') sticker.followTextId = null
    if (sticker.advancedMask !== undefined && sticker.advancedMask !== null) {
      if (!Array.isArray(sticker.advancedMask.points) || sticker.advancedMask.points.length < 3) {
        sticker.advancedMask = null
      }
    }
    if (sticker.blend && !BLEND_MODES.some((b) => b.id === sticker.blend)) sticker.blend = 'normal'
  }
  if (!Array.isArray(edit.shapes)) edit.shapes = []
  for (const shape of edit.shapes) {
    if (!['rect', 'circle', 'line', 'arrow'].includes(shape.kind ?? '')) shape.kind = 'rect'
    if (typeof shape.opacity !== 'number') shape.opacity = 1
    if (!shape.blend) shape.blend = 'normal'
    if (!Array.isArray(shape.keyframes)) shape.keyframes = []
    shape.mask = migrateMask(shape.mask)
    if (typeof shape.strokeWidth !== 'number') shape.strokeWidth = 0
    if (typeof shape.fill !== 'string') shape.fill = '#ffffff'
    if (typeof shape.stroke !== 'string') shape.stroke = '#000000'
    if (shape.blend && !BLEND_MODES.some((b) => b.id === shape.blend)) shape.blend = 'normal'
  }
  const migratePip = (pip: PipOverlay): void => {
    if (typeof pip.opacity !== 'number') pip.opacity = 1
    if (!pip.blend) pip.blend = 'normal'
    pip.chroma = migrateChromaKey(pip.chroma)
    pip.mask = migrateMask(pip.mask)
    // Round 5, §17: advanced mask + border/shadow + extended blends.
    if (pip.advancedMask !== undefined && pip.advancedMask !== null) {
      if (!Array.isArray(pip.advancedMask.points) || pip.advancedMask.points.length < 3) {
        pip.advancedMask = null
      }
    }
    if (typeof pip.borderWidth !== 'number') pip.borderWidth = 0
    pip.borderWidth = Math.max(0, Math.min(20, pip.borderWidth))
    if (typeof pip.borderColor !== 'string' || pip.borderColor.length === 0) pip.borderColor = '#ffffff'
    if (typeof pip.shadow !== 'number') pip.shadow = 0
    pip.shadow = Math.max(0, Math.min(1, pip.shadow))
    // Round 5, item 1: motion-tracking keyframes (empty by default).
    if (!Array.isArray(pip.keyframes)) pip.keyframes = []
    if (pip.blend && !BLEND_MODES.some((b) => b.id === pip.blend)) pip.blend = 'normal'
  }
  for (const pip of edit.pips) migratePip(pip)
  for (const pip of edit.pips2) migratePip(pip)
  for (const track of edit.music) {
    if (!track.kind) track.kind = 'music'
    if (typeof track.fadeIn !== 'number') track.fadeIn = 0
    if (typeof track.fadeOut !== 'number') track.fadeOut = 0
    if (!VOICE_EFFECTS.some((v) => v.id === track.voiceEffect)) track.voiceEffect = 'none'
    if (typeof track.noiseReduction !== 'boolean') track.noiseReduction = false
    // Round 4, §1: new music-track fields.
    if (typeof track.ducking !== 'boolean') track.ducking = false
    if (!Array.isArray(track.volumeKeyframes)) track.volumeKeyframes = []
    track.volumeKeyframes = track.volumeKeyframes
      .filter((k) => k && typeof k.t === 'number' && typeof k.volume === 'number')
      .map((k) => ({ t: Math.max(0, k.t), volume: Math.max(0, Math.min(1, k.volume)) }))
      .sort((a, b) => a.t - b.t)
    if (typeof track.speed !== 'number') track.speed = 1
    track.speed = Math.max(0.5, Math.min(2, track.speed))
    if (typeof track.normalize !== 'boolean') track.normalize = false
    if (!Array.isArray(track.beats)) track.beats = []
    track.beats = track.beats.filter((b) => typeof b === 'number' && b >= 0).sort((a, b) => a - b)
    if (track.category !== undefined && typeof track.category !== 'string') delete track.category
    if (typeof track.muted !== 'boolean') track.muted = false
    if (typeof track.locked !== 'boolean') track.locked = false
    if (typeof track.solo !== 'boolean') track.solo = false
    // Round 5, §17: new music-track fields.
    if (typeof track.crossfadeSeconds !== 'number') track.crossfadeSeconds = 0
    track.crossfadeSeconds = Math.max(0, Math.min(5, track.crossfadeSeconds))
    if (typeof track.sfxRate !== 'number') track.sfxRate = 1
    track.sfxRate = Math.max(0.5, Math.min(2, track.sfxRate))
    if (typeof track.sfxPitch !== 'number') track.sfxPitch = 0
    track.sfxPitch = Math.max(-12, Math.min(12, track.sfxPitch))
  }
  // Round 4, §1: edit-level fields.
  if (!edit.canvasBg || typeof edit.canvasBg !== 'object') edit.canvasBg = { ...DEFAULT_CANVAS_BG }
  if (!['black', 'blur', 'color', 'image'].includes(edit.canvasBg.mode ?? '')) edit.canvasBg.mode = 'black'
  if (typeof edit.canvasBg.color !== 'string' || edit.canvasBg.color.length === 0) edit.canvasBg.color = '#000000'
  if (typeof edit.safeZones !== 'boolean') edit.safeZones = false
  if (typeof edit.loopStart !== 'number') edit.loopStart = null
  if (typeof edit.loopEnd !== 'number') edit.loopEnd = null
  if (!Array.isArray(edit.markers)) edit.markers = []
  edit.markers = edit.markers.filter(
    (m): m is { id: string; time: number; label: string } =>
      !!m && typeof m.id === 'string' && typeof m.time === 'number' && typeof m.label === 'string',
  )
  if (edit.splitScreen !== 'side' && edit.splitScreen !== 'top') edit.splitScreen = 'none'
  if (edit.reframeMode !== 'center' && edit.reframeMode !== 'face') edit.reframeMode = 'off'
  // Round 5, §17: edit-level fields.
  if (!Array.isArray(edit.adjustmentLayers)) edit.adjustmentLayers = []
  edit.adjustmentLayers = edit.adjustmentLayers.filter(
    (l): l is AdjustmentLayer =>
      !!l && typeof l.id === 'string' && typeof l.start === 'number' && typeof l.end === 'number'
      && l.end > l.start,
  )
  if (!edit.camAngles || typeof edit.camAngles !== 'object') edit.camAngles = { switches: [] }
  if (!Array.isArray(edit.camAngles.switches)) edit.camAngles.switches = []
  edit.camAngles.switches = edit.camAngles.switches
    .filter((s) => s && typeof s.t === 'number' && (s.angle === 'a' || s.angle === 'b'))
    .sort((a, b) => a.t - b.t)
  if (!edit.grade || typeof edit.grade !== 'object') edit.grade = {}
  if (edit.grade.lutId !== undefined && edit.grade.lutId !== null && typeof edit.grade.lutId !== 'string') {
    edit.grade.lutId = null
  }
  if (!Array.isArray(edit.customLuts)) edit.customLuts = []
  edit.customLuts = edit.customLuts.filter(
    (l): l is CustomLut =>
      !!l && typeof l.id === 'string' && typeof l.name === 'string' && typeof l.cubeText === 'string',
  )
  if (!edit.mastering || typeof edit.mastering !== 'object') edit.mastering = { ...DEFAULT_MASTERING_SETTINGS }
  if (typeof edit.mastering.enabled !== 'boolean') edit.mastering.enabled = false
  if (typeof edit.mastering.targetLufs !== 'number') edit.mastering.targetLufs = -14
  edit.mastering.targetLufs = Math.max(-30, Math.min(0, edit.mastering.targetLufs))
  if (!DUCKING_PROFILES[edit.duckingProfile as DuckingProfileId]) edit.duckingProfile = 'voiceover'
  if (
    edit.safeAreaPreset !== null &&
    edit.safeAreaPreset !== undefined &&
    !SAFE_AREA_PRESETS[edit.safeAreaPreset as SafeAreaPlatform]
  ) {
    edit.safeAreaPreset = null
  }
  if (edit.safeAreaPreset === undefined) edit.safeAreaPreset = null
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
