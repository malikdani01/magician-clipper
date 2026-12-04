/**
 * Studio Editor — text-to-speech client (round 4, §5).
 *
 * Calls the Laravel endpoint POST /api/v1/voices/tts, which mirrors
 * the worker's `_gemini_tts_audio` exactly (same model, same request
 * shape, WAV-or-PCM-wrap). No fake audio, no browser
 * `speechSynthesis` fallback: when the Gemini key is not configured
 * the endpoint answers 422 `gemini_not_configured` and this client
 * reports `notConfigured: true` so the UI can disable Generate with
 * an honest message.
 */

import { API_URL, getToken } from './api'

export type TtsResult =
  | { ok: true; blob: Blob; voice: string }
  | { ok: false; error: string; notConfigured?: boolean }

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
    if (typeof b.error === 'string' && b.error) return b.error
  }
  return fallback
}

/**
 * GET /api/v1/voices/tts-options — Gemini voice names + whether the
 * Gemini key is configured (boolean only, never the key). On failure
 * (no token / unreachable) returns an empty list with
 * geminiConfigured null, so the caller can tell "unreachable" apart
 * from "key not set".
 */
export async function listTtsVoices(): Promise<{
  voices: string[]
  geminiConfigured: boolean | null
}> {
  if (!getToken()) return { voices: [], geminiConfigured: null }
  try {
    const res = await fetch(`${API_URL}/voices/tts-options`, { headers: authHeaders() })
    if (!res.ok) return { voices: [], geminiConfigured: null }
    const body = (await res.json()) as {
      voices?: { id?: string }[]
      gemini_configured?: boolean
    }
    const voices = Array.isArray(body.voices) ? body.voices : []
    return {
      voices: voices
        .map((v) => (typeof v.id === 'string' ? v.id : ''))
        .filter((id) => id.length > 0),
      geminiConfigured: typeof body.gemini_configured === 'boolean' ? body.gemini_configured : null,
    }
  } catch {
    return { voices: [], geminiConfigured: null }
  }
}

/**
 * POST /api/v1/voices/tts — synthesise `text` with `voice`, returns the
 * WAV blob. Never throws for HTTP errors (those come back as
 * `{ok:false}`); throws only on network failure (caller shows it).
 */
export async function synthesizeSpeech(text: string, voice: string): Promise<TtsResult> {
  const trimmed = text.trim()
  if (trimmed.length === 0) {
    return { ok: false, error: 'Enter some text to speak.' }
  }
  if (trimmed.length > 500) {
    return { ok: false, error: 'Text is too long — 500 characters maximum.' }
  }
  const res = await fetch(`${API_URL}/voices/tts`, {
    method: 'POST',
    headers: { ...authHeaders(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: trimmed, voice }),
  })
  if (res.ok) {
    const blob = await res.blob()
    if (blob.size === 0) {
      return { ok: false, error: 'The speech service returned an empty file.' }
    }
    return { ok: true, blob, voice }
  }
  const body: unknown = await res.json().catch(() => null)
  const errorCode =
    body && typeof body === 'object' ? (body as Record<string, unknown>).error : undefined
  if (res.status === 422 && errorCode === 'gemini_not_configured') {
    return {
      ok: false,
      error: 'Text-to-speech needs the Gemini key — add it in the server settings and try again.',
      notConfigured: true,
    }
  }
  return {
    ok: false,
    error: serverMessage(body, `Text-to-speech failed (HTTP ${res.status})`),
  }
}

/** Short sample text for voice previews (round 5, item 35). */
export const VOICE_PREVIEW_TEXT = 'Hello! This is a preview of this voice.'

/**
 * Preview one voice (round 5, item 35): synthesises the short sample
 * text through the SAME Gemini TTS endpoint as `synthesizeSpeech`.
 * When the key is not configured the endpoint answers 422 and this
 * returns `{ok: false, notConfigured: true}` — the UI disables the
 * preview button with the honest note. NEVER faked: no browser
 * `speechSynthesis` fallback, no canned audio.
 */
export async function previewVoice(voice: string): Promise<TtsResult> {
  return synthesizeSpeech(VOICE_PREVIEW_TEXT, voice)
}
