/**
 * Studio Editor — preset stores (round 5, items 13, 24, 59).
 *
 * All stores live in localStorage (no server): named transition /
 * effect combos (item 13), custom speed-ramp (velocity) curves
 * (item 59), and export presets (item 24 — the editor's export dialog
 * reads these). Also the pending handoff keys the new pages (items
 * 21–23) use to hand a template / effect / audio to the editor: the
 * pages agent writes them, the editor reads + clears them on mount
 * via the helpers at the bottom.
 */

import type { EditorEdit, EffectId, ExportFps, ExportQuality, FilterId, TextStyle, Transition } from './editor-model'
import { newId } from './editor-model'
import type { BezierVelocityCurve } from './editor-velocity'

// ---------------------------------------------------------------------------
// Transition / effect presets (item 13)
// ---------------------------------------------------------------------------

export interface EffectPreset {
  id: string
  name: string
  createdAt: string
  transition?: Transition
  filter?: FilterId
  effect?: EffectId
  textStyle?: TextStyle
}

const EFFECT_PRESETS_KEY = 'magician-clipper.editor-effect-presets.v1'

export function loadEffectPresets(): EffectPreset[] {
  try {
    const raw = window.localStorage.getItem(EFFECT_PRESETS_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (p): p is EffectPreset => !!p && typeof p === 'object' && typeof (p as EffectPreset).id === 'string',
    )
  } catch {
    return []
  }
}

export function saveEffectPreset(preset: Omit<EffectPreset, 'id' | 'createdAt'>): EffectPreset {
  const record: EffectPreset = {
    ...preset,
    id: newId(),
    createdAt: new Date().toISOString(),
  }
  const all = loadEffectPresets()
  all.push(record)
  try {
    window.localStorage.setItem(EFFECT_PRESETS_KEY, JSON.stringify(all))
  } catch {
    // Storage full — the record still exists for this session.
  }
  return record
}

export function deleteEffectPreset(id: string): void {
  try {
    const kept = loadEffectPresets().filter((p) => p.id !== id)
    window.localStorage.setItem(EFFECT_PRESETS_KEY, JSON.stringify(kept))
  } catch {
    // Ignore storage errors.
  }
}

/**
 * Apply a preset to an edit (new edit, never mutates): transition on
 * every segment after the first, filter + effect on every segment,
 * text style on every text overlay. Fields the preset does not set
 * are left alone.
 */
export function applyEffectPresetToEdit(edit: EditorEdit, preset: EffectPreset): EditorEdit {
  return {
    ...edit,
    segments: edit.segments.map((seg, i) => ({
      ...seg,
      ...(preset.filter ? { filter: preset.filter } : {}),
      ...(preset.effect ? { effect: preset.effect } : {}),
      ...(preset.transition && i > 0 ? { transition: { ...preset.transition } } : {}),
    })),
    texts: preset.textStyle
      ? edit.texts.map((t) => ({ ...t, style: preset.textStyle as TextStyle }))
      : edit.texts,
  }
}

// ---------------------------------------------------------------------------
// Speed-ramp presets (item 59 — custom velocity curves)
// ---------------------------------------------------------------------------

export interface SpeedRampPreset {
  id: string
  name: string
  createdAt: string
  curve: BezierVelocityCurve
}

const SPEED_RAMP_PRESETS_KEY = 'magician-clipper.editor-speed-ramps.v1'

export function loadSpeedRampPresets(): SpeedRampPreset[] {
  try {
    const raw = window.localStorage.getItem(SPEED_RAMP_PRESETS_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (p): p is SpeedRampPreset =>
        !!p && typeof p === 'object' && typeof (p as SpeedRampPreset).id === 'string'
        && Array.isArray((p as SpeedRampPreset).curve?.points),
    )
  } catch {
    return []
  }
}

export function saveSpeedRampPreset(name: string, curve: BezierVelocityCurve): SpeedRampPreset {
  const record: SpeedRampPreset = {
    id: newId(),
    name: name.trim() || 'Custom ramp',
    createdAt: new Date().toISOString(),
    curve: JSON.parse(JSON.stringify(curve)) as BezierVelocityCurve,
  }
  const all = loadSpeedRampPresets()
  all.push(record)
  try {
    window.localStorage.setItem(SPEED_RAMP_PRESETS_KEY, JSON.stringify(all))
  } catch {
    // Ignore storage errors.
  }
  return record
}

export function deleteSpeedRampPreset(id: string): void {
  try {
    const kept = loadSpeedRampPresets().filter((p) => p.id !== id)
    window.localStorage.setItem(SPEED_RAMP_PRESETS_KEY, JSON.stringify(kept))
  } catch {
    // Ignore storage errors.
  }
}

// ---------------------------------------------------------------------------
// Export presets (item 24)
// ---------------------------------------------------------------------------

export interface ExportPreset {
  id: string
  name: string
  fps: ExportFps
  /** Long edge in px (360/480/720/1080). */
  resolution: number
  quality: ExportQuality
  withoutAudio: boolean
}

export const DEFAULT_EXPORT_PRESETS: ExportPreset[] = [
  { id: 'tiktok-1080', name: 'TikTok 1080p/30', fps: 30, resolution: 1080, quality: 'recommended', withoutAudio: false },
  { id: 'reels-1080', name: 'Reels 1080p/30', fps: 30, resolution: 1080, quality: 'recommended', withoutAudio: false },
  { id: 'shorts-1080', name: 'YouTube Shorts 1080p/30', fps: 30, resolution: 1080, quality: 'recommended', withoutAudio: false },
  { id: 'draft-480', name: 'Draft 480p/24', fps: 24, resolution: 480, quality: 'lower', withoutAudio: false },
]

const EXPORT_PRESETS_KEY = 'magician-clipper.editor-export-presets.v1'

/** Built-ins first, then the user's saved customs. */
export function loadExportPresets(): ExportPreset[] {
  let customs: ExportPreset[] = []
  try {
    const raw = window.localStorage.getItem(EXPORT_PRESETS_KEY)
    if (raw) {
      const parsed: unknown = JSON.parse(raw)
      if (Array.isArray(parsed)) {
        customs = parsed.filter(
          (p): p is ExportPreset =>
            !!p && typeof p === 'object' && typeof (p as ExportPreset).id === 'string'
            && typeof (p as ExportPreset).resolution === 'number',
        )
      }
    }
  } catch {
    customs = []
  }
  return [...DEFAULT_EXPORT_PRESETS, ...customs]
}

export function saveExportPreset(preset: Omit<ExportPreset, 'id'>): ExportPreset {
  const record: ExportPreset = { ...preset, id: newId() }
  const customs = loadExportPresets().filter((p) => !DEFAULT_EXPORT_PRESETS.some((d) => d.id === p.id))
  customs.push(record)
  try {
    window.localStorage.setItem(EXPORT_PRESETS_KEY, JSON.stringify(customs))
  } catch {
    // Ignore storage errors.
  }
  return record
}

export function deleteExportPreset(id: string): void {
  if (DEFAULT_EXPORT_PRESETS.some((d) => d.id === id)) return // built-ins cannot be deleted
  try {
    const kept = loadExportPresets()
      .filter((p) => !DEFAULT_EXPORT_PRESETS.some((d) => d.id === p.id))
      .filter((p) => p.id !== id)
    window.localStorage.setItem(EXPORT_PRESETS_KEY, JSON.stringify(kept))
  } catch {
    // Ignore storage errors.
  }
}

// ---------------------------------------------------------------------------
// Pending handoffs from the new pages (items 21–23)
// ---------------------------------------------------------------------------

export const PENDING_TEMPLATE_KEY = 'magician-clipper.pending-template'
export const PENDING_EFFECT_KEY = 'magician-clipper.pending-effect'
export const PENDING_AUDIO_KEY = 'magician-clipper.pending-audio'

export interface PendingTemplate {
  /** Built-in template id or a user-template id. */
  templateId: string
}

export interface PendingEffect {
  /** Transition type, filter id or effect id — the editor applies what it recognises. */
  kind: 'transition' | 'filter' | 'effect'
  id: string
}

export interface PendingAudio {
  /** Openverse / library track id + name; the file itself is fetched by the editor. */
  trackId: string
  name: string
  url?: string
}

function readPending<T>(key: string): T | null {
  try {
    const raw = window.localStorage.getItem(key)
    if (!raw) return null
    window.localStorage.removeItem(key)
    const parsed: unknown = JSON.parse(raw)
    return parsed as T
  } catch {
    return null
  }
}

function storePending(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // Ignore storage errors.
  }
}

/** Read + clear the pending template (null when none). The editor calls this on mount. */
export function readPendingTemplate(): PendingTemplate | null {
  return readPending<PendingTemplate>(PENDING_TEMPLATE_KEY)
}

export function storePendingTemplate(templateId: string): void {
  storePending(PENDING_TEMPLATE_KEY, { templateId } satisfies PendingTemplate)
}

/** Read + clear the pending effect (null when none). */
export function readPendingEffect(): PendingEffect | null {
  return readPending<PendingEffect>(PENDING_EFFECT_KEY)
}

export function storePendingEffect(effect: PendingEffect): void {
  storePending(PENDING_EFFECT_KEY, effect)
}

/** Read + clear the pending audio (null when none). */
export function readPendingAudio(): PendingAudio | null {
  return readPending<PendingAudio>(PENDING_AUDIO_KEY)
}

export function storePendingAudio(audio: PendingAudio): void {
  storePending(PENDING_AUDIO_KEY, audio)
}

/**
 * Apply a pending effect from the Effects store page to an edit
 * (new edit, never mutates): a transition goes on every segment after
 * the first, a filter / effect on every segment. Unknown ids leave
 * the edit unchanged.
 */
export function applyPendingEffectToEdit(edit: EditorEdit, pending: PendingEffect): EditorEdit {
  if (pending.kind === 'transition') {
    const known = ['none', 'fade', 'dissolve', 'slide', 'zoom', 'wipe', 'zoom-out', 'spin', 'glitch', 'push', 'iris', 'flash', 'cross-zoom']
    if (!known.includes(pending.id)) return edit
    return {
      ...edit,
      segments: edit.segments.map((seg, i) =>
        i > 0 ? { ...seg, transition: { type: pending.id as Transition['type'], duration: seg.transition?.duration ?? 0.5 } } : seg,
      ),
    }
  }
  if (pending.kind === 'filter') {
    const known = ['none', 'bw', 'sepia', 'vintage', 'vivid', 'cool', 'warm', 'fade', 'noir', 'blur', 'dramatic', 'golden', 'teal-orange', 'cross-process', 'lomo', 'polaroid', 'night', 'sunset', 'mono-red', 'cold-blue']
    if (!known.includes(pending.id)) return edit
    return { ...edit, segments: edit.segments.map((seg) => ({ ...seg, filter: pending.id as FilterId })) }
  }
  const known = ['none', 'fade-in', 'fade-out', 'fade-in-out', 'zoom-in', 'shake', 'glitch', 'blur-soft', 'pixelate', 'vhs', 'light-leak', 'old-film']
  if (!known.includes(pending.id)) return edit
  return { ...edit, segments: edit.segments.map((seg) => ({ ...seg, effect: pending.id as EffectId })) }
}
