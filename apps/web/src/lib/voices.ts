/**
 * Batch 22 (2026-11-29): Voices client.
 * GET/POST/DELETE /api/v1/voices, GET /api/v1/voices/tts-options,
 * GET/PATCH /api/v1/settings/voice-clone and POST /api/v1/settings/voice-clone/test.
 *
 * Cloned voices are the user's own voice clones (name + reference
 * audio). The voice-clone API key is NEVER returned by the backend —
 * the page only knows one is saved (has_key); it is only ever sent
 * when the user types a new one. TTS options are the Gemini preset
 * voices plus the cloned voices, offered as a picker — no voice is
 * ever invented here; an empty list is shown honestly as empty.
 */
import { API_URL, getToken } from './api'

export interface ClonedVoice {
  id: number | string
  name: string
  provider: string
  voice_id: string | null
  sample_url: string | null
  created_at: string
}

export interface TtsVoiceOption {
  id: string
  label: string
  provider: string
}

/**
 * Voice-clone key settings. The key value itself is write-only and
 * is never returned — only whether one is saved.
 */
export interface VoiceCloneSettings {
  has_key: boolean
}

function authHeaders(): Record<string, string> {
  const token = getToken()
  return token ? { Authorization: `Bearer ${token}` } : {}
}

async function authed(path: string, init?: RequestInit): Promise<Response> {
  return fetch(`${API_URL}${path}`, {
    ...init,
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      ...authHeaders(),
      ...(init?.headers ?? {}),
    },
  })
}

/** Multipart upload — no Content-Type header, the browser sets the boundary. */
async function authedMultipart(path: string, form: FormData): Promise<Response> {
  return fetch(`${API_URL}${path}`, {
    method: 'POST',
    body: form,
    headers: { Accept: 'application/json', ...authHeaders() },
  })
}

function serverMessage(body: unknown, fallback: string): string {
  if (body && typeof body === 'object') {
    const b = body as Record<string, unknown>
    if (typeof b.message === 'string' && b.message) return b.message
    if (b.errors && typeof b.errors === 'object') {
      const first = Object.values(b.errors as Record<string, unknown>)[0]
      if (Array.isArray(first) && typeof first[0] === 'string') return first[0]
    }
  }
  return fallback
}

/** GET /api/v1/voices — the user's cloned voices, newest first. */
export async function listVoices(): Promise<ClonedVoice[]> {
  const res = await authed('/voices')
  if (!res.ok) throw new Error(`Voices could not be loaded (HTTP ${res.status}).`)
  const body = (await res.json()) as { voices?: ClonedVoice[] }
  return Array.isArray(body.voices) ? body.voices : []
}

export interface CreateVoiceResult {
  ok: boolean
  voice?: ClonedVoice
  error?: string
}

/**
 * POST /api/v1/voices (multipart: name, provider, reference_audio) —
 * clone a voice from a short reference recording.
 */
export async function createVoice(
  name: string,
  provider: string,
  referenceAudio: File,
): Promise<CreateVoiceResult> {
  try {
    const form = new FormData()
    form.append('name', name)
    form.append('provider', provider)
    form.append('reference_audio', referenceAudio)
    const res = await authedMultipart('/voices', form)
    const body = (await res.json().catch(() => null)) as {
      voice?: ClonedVoice
      message?: string
    } | null
    if (!res.ok) {
      return { ok: false, error: serverMessage(body, `HTTP ${res.status}`) }
    }
    return { ok: true, voice: body?.voice }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Could not reach the backend.' }
  }
}

/** DELETE /api/v1/voices/{id} — the clone stops working immediately. */
export async function deleteVoice(id: number | string): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await authed(`/voices/${encodeURIComponent(String(id))}`, { method: 'DELETE' })
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { message?: string } | null
      return { ok: false, error: serverMessage(body, `HTTP ${res.status}`) }
    }
    return { ok: true }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Could not reach the backend.' }
  }
}

/**
 * GET /api/v1/voices/tts-options — Gemini preset voices plus the
 * cloned voices, for the text-to-speech picker.
 */
export async function listTtsOptions(): Promise<TtsVoiceOption[]> {
  const res = await authed('/voices/tts-options')
  if (!res.ok) throw new Error(`Voice options could not be loaded (HTTP ${res.status}).`)
  const body = (await res.json()) as { voices?: TtsVoiceOption[] }
  return Array.isArray(body.voices) ? body.voices : []
}

/** GET /api/v1/settings/voice-clone — only whether a key is saved. */
export async function getVoiceCloneSettings(): Promise<VoiceCloneSettings> {
  const res = await authed('/settings/voice-clone')
  if (!res.ok) {
    throw new Error(`Voice-clone settings could not be loaded (HTTP ${res.status}).`)
  }
  const body = (await res.json()) as {
    has_key?: boolean
    voice_clone?: { has_key?: boolean }
    settings?: { has_key?: boolean }
  }
  const hasKey = body.has_key ?? body.voice_clone?.has_key ?? body.settings?.has_key ?? false
  return { has_key: hasKey === true }
}

export interface SaveVoiceCloneSettingsResult {
  ok: boolean
  settings?: VoiceCloneSettings
  error?: string
}

/** PATCH /api/v1/settings/voice-clone — save a new key (write-only). */
export async function saveVoiceCloneSettings(
  apiKey: string,
): Promise<SaveVoiceCloneSettingsResult> {
  try {
    const res = await authed('/settings/voice-clone', {
      method: 'PATCH',
      body: JSON.stringify({ api_key: apiKey }),
    })
    const body = (await res.json().catch(() => null)) as {
      has_key?: boolean
      voice_clone?: { has_key?: boolean }
      message?: string
    } | null
    if (!res.ok) {
      return { ok: false, error: serverMessage(body, `HTTP ${res.status}`) }
    }
    const hasKey = body?.has_key ?? body?.voice_clone?.has_key
    return { ok: true, settings: typeof hasKey === 'boolean' ? { has_key: hasKey } : undefined }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Could not reach the backend.' }
  }
}

/**
 * POST /api/v1/settings/voice-clone/test — the backend really tries
 * the saved key and reports the real outcome. Never a fake "OK".
 */
export async function testVoiceCloneSettings(): Promise<{ ok: boolean; message: string }> {
  try {
    const res = await authed('/settings/voice-clone/test', { method: 'POST', body: '{}' })
    const body = (await res.json().catch(() => null)) as { ok?: boolean; message?: string } | null
    return {
      ok: res.ok && body?.ok === true,
      message: serverMessage(body, res.ok ? 'Connected.' : `HTTP ${res.status}`),
    }
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : 'Could not reach the backend.' }
  }
}
