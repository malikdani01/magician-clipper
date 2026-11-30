/**
 * Job presets API client — GET/POST/DELETE /api/v1/presets.
 * A preset is a named snapshot of the New Job settings (no source —
 * the video/link is always chosen fresh when the preset is loaded).
 * All calls hit the real Laravel backend; errors surface the backend's
 * exact message.
 */

import { API_URL, getToken } from './api'
import type { CaptionLanguage, CaptionPosition, ClipLayout, ColourGrade, HeadlineStyle, OstLanguage, OstPosition, SelectionMode, Sfx, TranslationLanguageCode } from './jobs'

export interface PresetSettings {
  platform: 'tiktok' | 'instagram'
  aspect_ratio: '9:16' | '16:9' | '1:1' | '4:5'
  clip_count: number
  duration_mode: 'exact' | 'minimum' | 'maximum' | 'min_max'
  duration_seconds: number
  duration_min_seconds: number | null
  duration_max_seconds: number | null
  captions_enabled: boolean
  captions_language: CaptionLanguage
  caption_style: string
  selection_mode: SelectionMode
  on_screen_text: boolean
  /** Batch 1 enhancements (2026-11-25); default ON. */
  auto_zoom: boolean
  face_tracking: boolean
  silence_removal: boolean
  filler_removal: boolean
  /** Batch 15 (2026-11-28): pattern interrupts (no wizard toggle —
   * always ON) and loop-perfect clips (Step 2 toggle, default OFF).
   * Absent on old presets, where the wizard keeps ON / OFF. */
  pattern_interrupts?: boolean
  loop_perfect?: boolean
  /** Batch 16 (2026-11-28): caption intelligence — all default ON,
   * no wizard toggles. Absent on old presets, where the worker
   * treats them as ON. */
  face_aware_captions?: boolean
  speaker_colours?: boolean
  emotion_emphasis?: boolean
  dynamic_headline?: boolean
  scroll_stopper?: boolean
  /** Batch 17 (2026-11-28): quality — stabilization, denoise +
   * voice cleanup, speed ramps — all default ON, no wizard
   * toggles. Absent on old presets, where the worker treats them
   * as ON. */
  stabilization?: boolean
  denoise_cleanup?: boolean
  speed_ramps?: boolean
  /** AI hook rewrite (List #2 item 8, own batch after Batch 18,
   * 2026-11-29): Step 2 toggle, default ON. Absent on old
   * presets, where the wizard keeps ON. */
  ai_hook_rewrite?: boolean
  /** Batch 19 (2026-11-29): prompt moment search (empty = auto-
   * selection) + B-roll toggle (default OFF). A preset stores
   * them — unlike manual windows they are not tied to one source. */
  moment_prompt?: string | null
  b_roll?: boolean
  /** Batch 18 (2026-11-28): manual windows + series — optional
   * here so a cloned job can carry them into the wizard, but a
   * preset NEVER stores them (they name moments in one specific
   * source; a preset is meant to be reused across sources). The
   * preset snapshot in Clipper.tsx leaves them out on purpose. */
  manual_windows?: { start: number; end: number }[] | null
  series_parts?: number | null
  series_title?: string | null
  /** Batch 2 headline look + caption position (2026-11-25); defaults
   * bold_bar / bottom. */
  headline_style: HeadlineStyle
  caption_position: CaptionPosition
  /** Batch 9 OST position (2026-11-25); absent on old presets, where
   * the job default derives from the headline style. */
  ost_position?: OstPosition
  /** Batch 9 OST language (2026-11-25); absent on old presets,
   * where the headline stays in the source language. */
  ost_language?: OstLanguage
  /** Batch 9 SFX sting (2026-11-25); absent means 'none'. */
  sfx?: Sfx
  /** Batch 9 colour grade (2026-11-25); absent means 'none' —
   * no filter, the render pipeline is untouched. */
  colour_grade?: ColourGrade
  /** Batch 3 beat sync (2026-11-25); default ON. */
  beat_sync: boolean
  /** Batch 3 caption translation (2026-11-25; broadened Batch 9);
   * default 'none'. */
  caption_translation: 'none' | TranslationLanguageCode
  /** Batch 3 export ratios (2026-11-25); default ['9:16']. */
  export_ratios: string[]
  /** Batch 11 export tier (2026-11-25); absent on old presets,
   * where the wizard keeps '720p'. Batch 23 (2026-11-30): the
   * resolution rides too ('2160p' = 4K) so a preset keeps a 4K
   * pick; the wizard still gates it at submit. */
  export_quality?: '720p' | '1080p'
  export_resolution?: '720p' | '1080p' | '2160p'
  /** Batch 4 logo overlay (2026-11-25); default OFF. */
  logo_overlay: boolean
  /** Batch 6 caption safe zone (2026-11-25); default ON. */
  caption_safe_zone: boolean
  /** Batch 7 whole-clip on-screen text (2026-11-25); defaults OFF /
   * 'none' / null (empty text = OFF). */
  ost_persistent: boolean
  ost_animation: 'none' | 'slide' | 'fade' | 'pop'
  end_card: boolean
  end_card_text: string | null
  keyword_popups: boolean
  lower_third_text: string | null
  progress_bar: boolean
  job_type: 'myself' | 'campaign'
  campaign_requirements: string | null
  /** Batch 12: the full campaign brief. Batch 14: the wizard sends
   * only the brief — the structured fields it used to carry are
   * derived from the parse at creation, so presets no longer
   * store them (old presets that still have them are ignored). */
  campaign_brief?: string | null
  notes: string | null
  layout: ClipLayout
  content_type: string
  quality: 'draft' | 'standard' | 'high'
}

export interface JobPreset {
  id: number
  name: string
  settings: PresetSettings
  created_at: string
  updated_at: string
}

export type PresetResult =
  | { ok: true; preset: JobPreset }
  | { ok: false; error: string; status?: number }

function authHeaders(): Record<string, string> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  const token = getToken()
  if (token) headers['Authorization'] = `Bearer ${token}`
  return headers
}

function serverMessage(body: unknown, fallback: string): string {
  if (body && typeof body === 'object') {
    const b = body as Record<string, unknown>
    if (typeof b.message === 'string' && b.message) return b.message
    if (b.errors && typeof b.errors === 'object') {
      const messages = Object.entries(b.errors as Record<string, unknown>).flatMap(
        ([field, msgs]) =>
          Array.isArray(msgs)
            ? msgs.filter((m): m is string => typeof m === 'string').map((m) => `${field}: ${m}`)
            : [],
      )
      if (messages.length > 0) return messages.join(' ')
    }
  }
  return fallback
}

/** GET /api/v1/presets — the signed-in user's presets, newest first. */
export async function listPresets(): Promise<JobPreset[]> {
  if (!getToken()) return []
  try {
    const res = await fetch(`${API_URL}/presets`, { headers: authHeaders() })
    if (!res.ok) return []
    const body = (await res.json()) as { presets?: JobPreset[] }
    return Array.isArray(body.presets) ? body.presets : []
  } catch {
    return []
  }
}

/** POST /api/v1/presets — save the current New Job settings under a name. */
export async function createPreset(
  name: string,
  settings: PresetSettings,
): Promise<PresetResult> {
  if (!getToken()) return { ok: false, error: 'Sign in to save a preset.' }
  try {
    const res = await fetch(`${API_URL}/presets`, {
      method: 'POST',
      headers: { ...authHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, settings }),
    })
    const body: unknown = await res.json().catch(() => null)
    if (!res.ok) {
      return {
        ok: false,
        error: serverMessage(body, `Could not save the preset (HTTP ${res.status})`),
        status: res.status,
      }
    }
    const preset = (body as { preset?: JobPreset }).preset
    if (!preset || typeof preset.id !== 'number') {
      return { ok: false, error: 'The server did not return the saved preset.' }
    }
    return { ok: true, preset }
  } catch {
    return { ok: false, error: 'Backend is not reachable.' }
  }
}

/** GET /api/v1/presets/{id} — one of my presets (Batch 21). */
export async function getPreset(
  id: number,
): Promise<{ ok: true; preset: JobPreset } | { ok: false; error: string; status?: number }> {
  if (!getToken()) return { ok: false, error: 'Sign in to open a template.' }
  try {
    const res = await fetch(`${API_URL}/presets/${id}`, { headers: authHeaders() })
    const body: unknown = await res.json().catch(() => null)
    if (!res.ok) {
      return {
        ok: false,
        error: serverMessage(body, `Could not open the template (HTTP ${res.status})`),
        status: res.status,
      }
    }
    const preset = (body as { preset?: JobPreset }).preset
    if (!preset || typeof preset.id !== 'number') {
      return { ok: false, error: 'The server did not return the template.' }
    }
    return { ok: true, preset }
  } catch {
    return { ok: false, error: 'Backend is not reachable.' }
  }
}

/** PATCH /api/v1/presets/{id} — rename and/or replace the settings
 * of one of my presets (Batch 21). Either field may be sent alone;
 * settings are validated exactly like on create. */
export async function updatePreset(
  id: number,
  patch: { name?: string; settings?: PresetSettings },
): Promise<PresetResult> {
  if (!getToken()) return { ok: false, error: 'Sign in to edit a template.' }
  try {
    const res = await fetch(`${API_URL}/presets/${id}`, {
      method: 'PATCH',
      headers: { ...authHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    })
    const body: unknown = await res.json().catch(() => null)
    if (!res.ok) {
      return {
        ok: false,
        error: serverMessage(body, `Could not save the template (HTTP ${res.status})`),
        status: res.status,
      }
    }
    const preset = (body as { preset?: JobPreset }).preset
    if (!preset || typeof preset.id !== 'number') {
      return { ok: false, error: 'The server did not return the saved template.' }
    }
    return { ok: true, preset }
  } catch {
    return { ok: false, error: 'Backend is not reachable.' }
  }
}

/** DELETE /api/v1/presets/{id} — delete one of my presets. */
export async function deletePreset(
  id: number,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!getToken()) return { ok: false, error: 'Sign in to delete a preset.' }
  try {
    const res = await fetch(`${API_URL}/presets/${id}`, {
      method: 'DELETE',
      headers: authHeaders(),
    })
    if (!res.ok) {
      const body: unknown = await res.json().catch(() => null)
      return {
        ok: false,
        error: serverMessage(body, `Could not delete the preset (HTTP ${res.status})`),
      }
    }
    return { ok: true }
  } catch {
    return { ok: false, error: 'Backend is not reachable.' }
  }
}
