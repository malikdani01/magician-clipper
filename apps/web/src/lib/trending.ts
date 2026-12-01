/**
 * Batch 25 (2026-12-01): Trending sounds API client.
 * GET /api/v1/trending-sounds — live TikTok trending sounds
 * (labelled trending, with the source that served them).
 * POST /api/v1/trending-sounds/{id}/save — download one cached
 * sound once and keep it as a saved library track (licence
 * 'tiktok-sound': licensed for use on TikTok only).
 *
 * Honest by design: when TikTok's list cannot be reached the
 * server answers available:false with the exact upstream reason —
 * the UI shows that reason, never a made-up list.
 */
import { API_URL, getToken } from './api'
import type { SavedMusicTrack } from './mediaLibrary'

export interface TrendingSound {
  id: number
  music_id: string
  title: string
  author: string | null
  play_url: string | null
  cover_url: string | null
  video_count: number | null
  source: string
  fetched_at: string | null
}

export type TrendingSoundsResult =
  | { ok: true; available: true; sounds: TrendingSound[]; fetched_at: string | null }
  | { ok: true; available: false; reason: string }
  | { ok: false; error: string }

function authHeaders(): Record<string, string> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  const token = getToken()
  if (token) headers['Authorization'] = `Bearer ${token}`
  return headers
}

function serverMessage(body: unknown, fallback: string): string {
  if (body && typeof body === 'object') {
    const message = (body as { message?: unknown }).message
    if (typeof message === 'string' && message.trim() !== '') return message
  }
  return fallback
}

export async function listTrendingSounds(): Promise<TrendingSoundsResult> {
  if (!getToken()) return { ok: false, error: 'Sign in to see trending sounds.' }
  try {
    const res = await fetch(`${API_URL}/trending-sounds`, { headers: authHeaders() })
    const body: unknown = await res.json().catch(() => null)
    if (!res.ok) {
      return { ok: false, error: serverMessage(body, `Could not load trending sounds (HTTP ${res.status})`) }
    }
    const data = body as { available?: unknown; sounds?: unknown; reason?: unknown; fetched_at?: unknown }
    if (data.available === false) {
      return {
        ok: true,
        available: false,
        reason: typeof data.reason === 'string' && data.reason ? data.reason : 'Trending sounds are unavailable right now.',
      }
    }
    return {
      ok: true,
      available: true,
      sounds: Array.isArray(data.sounds) ? (data.sounds as TrendingSound[]) : [],
      fetched_at: typeof data.fetched_at === 'string' ? data.fetched_at : null,
    }
  } catch {
    return { ok: false, error: 'Backend is not reachable.' }
  }
}

/** POST /api/v1/trending-sounds/{id}/save — keep one sound as a library track. */
export async function saveTrendingSound(
  id: number,
): Promise<{ ok: true; track: SavedMusicTrack } | { ok: false; error: string }> {
  if (!getToken()) return { ok: false, error: 'Sign in to save a sound.' }
  try {
    const res = await fetch(`${API_URL}/trending-sounds/${id}/save`, {
      method: 'POST',
      headers: authHeaders(),
    })
    const body: unknown = await res.json().catch(() => null)
    if (!res.ok) {
      return { ok: false, error: serverMessage(body, `Could not save the sound (HTTP ${res.status})`) }
    }
    const track = (body as { track?: SavedMusicTrack }).track
    if (!track || typeof track.id !== 'number') {
      return { ok: false, error: 'The server did not return the saved track.' }
    }
    return { ok: true, track }
  } catch {
    return { ok: false, error: 'Backend is not reachable.' }
  }
}
