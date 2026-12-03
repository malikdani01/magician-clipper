/**
 * Batch 21 (2026-11-29): Stock Library API client.
 * GET /api/v1/library/stock (Pexels video search — needs the saved
 * Stock Footage key; 422 needs_key when there is none),
 * GET /api/v1/library/music (Openverse audio search — keyless, only
 * commercial + modification licences are ever offered),
 * GET/POST/DELETE /api/v1/library/music/saved (my saved tracks).
 *
 * Nothing here is faked: every item comes from the real source
 * with its real licence, and a saved track is a real audio file
 * the backend downloaded and ffprobe-checked. A search that the
 * source cannot answer returns an honest error, never empty
 * placeholder items.
 */
import { API_URL, getToken } from './api'

export interface StockClipItem {
  id: number
  title: string
  author: string
  author_url: string | null
  source_url: string
  /** The clip file to use in a job (largest MP4 at or under 1080p). */
  file_url: string
  preview_url: string | null
  duration_seconds: number | null
  license: string
  commercial_use_allowed: boolean
  width: number | null
  height: number | null
}

export interface MusicTrackItem {
  id: string
  title: string
  creator: string
  /** Direct audio file URL (only used to save the track). */
  audio_url: string
  source_url: string | null
  duration_seconds: number | null
  license: string
  license_name: string
  license_url: string | null
  commercial_use_allowed: boolean
  provider: string
}

export interface SavedMusicTrack {
  id: number
  title: string
  creator: string
  source_url: string | null
  file_size_bytes: number | null
  duration_seconds: number | null
  license: string
  license_name: string
  license_url: string | null
  commercial_use_allowed: boolean
  attribution: string
  created_at: string
  updated_at: string
}

export type StockSearchResult =
  | { ok: true; items: StockClipItem[]; total: number }
  | { ok: false; error: string; needsKey?: boolean; status?: number }

export type MusicSearchResult =
  | { ok: true; items: MusicTrackItem[]; total: number }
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

/** GET /api/v1/library/stock?q&orientation&page — Pexels videos. */
export async function searchStockClips(
  query: string,
  orientation?: 'landscape' | 'portrait' | 'square',
  page = 1,
): Promise<StockSearchResult> {
  if (!getToken()) return { ok: false, error: 'Sign in to search stock clips.' }
  try {
    const params = new URLSearchParams({ q: query, page: String(page) })
    if (orientation) params.set('orientation', orientation)
    const res = await fetch(`${API_URL}/library/stock?${params}`, { headers: authHeaders() })
    const body: unknown = await res.json().catch(() => null)
    if (!res.ok) {
      const b = body as { needs_key?: boolean } | null
      return {
        ok: false,
        error: serverMessage(body, `Stock search failed (HTTP ${res.status})`),
        needsKey: b?.needs_key === true,
        status: res.status,
      }
    }
    const b = body as { items?: StockClipItem[]; total_results?: number }
    return {
      ok: true,
      items: Array.isArray(b.items) ? b.items : [],
      total: typeof b.total_results === 'number' ? b.total_results : 0,
    }
  } catch {
    return { ok: false, error: 'Backend is not reachable.' }
  }
}

/** GET /api/v1/library/music?q&page — Openverse audio, commercial + modification only.
 * SFX search uses this same call with no category: Openverse rejects
 * category=sound with HTTP 400, and category=sound_effect matches
 * nothing (indexed audio records carry no category) — the query terms
 * themselves select sound effects. Do NOT re-add a category param. */
export async function searchMusicTracks(
  query: string,
  page = 1,
): Promise<MusicSearchResult> {
  if (!getToken()) return { ok: false, error: 'Sign in to search music.' }
  try {
    const params = new URLSearchParams({ q: query, page: String(page) })
    const res = await fetch(`${API_URL}/library/music?${params}`, { headers: authHeaders() })
    const body: unknown = await res.json().catch(() => null)
    if (!res.ok) {
      return {
        ok: false,
        error: serverMessage(body, `Music search failed (HTTP ${res.status})`),
        status: res.status,
      }
    }
    const b = body as { items?: MusicTrackItem[]; total_results?: number }
    return {
      ok: true,
      items: Array.isArray(b.items) ? b.items : [],
      total: typeof b.total_results === 'number' ? b.total_results : 0,
    }
  } catch {
    return { ok: false, error: 'Backend is not reachable.' }
  }
}

/** GET /api/v1/library/music/saved — my saved tracks, newest first. */
export async function listSavedMusic(): Promise<SavedMusicTrack[]> {
  if (!getToken()) return []
  try {
    const res = await fetch(`${API_URL}/library/music/saved`, { headers: authHeaders() })
    if (!res.ok) return []
    const body = (await res.json()) as { tracks?: SavedMusicTrack[] }
    return Array.isArray(body.tracks) ? body.tracks : []
  } catch {
    return []
  }
}

/** GET /api/v1/library/music/saved/{id} — one saved track. */
export async function getSavedMusic(
  id: number,
): Promise<{ ok: true; track: SavedMusicTrack } | { ok: false; error: string }> {
  if (!getToken()) return { ok: false, error: 'Sign in to open a saved track.' }
  try {
    const res = await fetch(`${API_URL}/library/music/saved/${id}`, { headers: authHeaders() })
    const body: unknown = await res.json().catch(() => null)
    if (!res.ok) {
      return { ok: false, error: serverMessage(body, `Could not open the track (HTTP ${res.status})`) }
    }
    const track = (body as { track?: SavedMusicTrack }).track
    if (!track || typeof track.id !== 'number') {
      return { ok: false, error: 'The server did not return the track.' }
    }
    return { ok: true, track }
  } catch {
    return { ok: false, error: 'Backend is not reachable.' }
  }
}

/** POST /api/v1/library/music/saved — download + keep an Openverse track. */
export async function saveMusicTrack(
  track: MusicTrackItem,
): Promise<{ ok: true; track: SavedMusicTrack } | { ok: false; error: string }> {
  if (!getToken()) return { ok: false, error: 'Sign in to save a track.' }
  try {
    const res = await fetch(`${API_URL}/library/music/saved`, {
      method: 'POST',
      headers: { ...authHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        audio_url: track.audio_url,
        title: track.title,
        creator: track.creator,
        license: track.license,
        license_url: track.license_url,
        source_url: track.source_url,
        duration_seconds: track.duration_seconds,
      }),
    })
    const body: unknown = await res.json().catch(() => null)
    if (!res.ok) {
      return { ok: false, error: serverMessage(body, `Could not save the track (HTTP ${res.status})`) }
    }
    const saved = (body as { track?: SavedMusicTrack }).track
    if (!saved || typeof saved.id !== 'number') {
      return { ok: false, error: 'The server did not return the saved track.' }
    }
    return { ok: true, track: saved }
  } catch {
    return { ok: false, error: 'Backend is not reachable.' }
  }
}

/** DELETE /api/v1/library/music/saved/{id} — delete a saved track (record + file). */
export async function deleteSavedMusic(
  id: number,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!getToken()) return { ok: false, error: 'Sign in to delete a track.' }
  try {
    const res = await fetch(`${API_URL}/library/music/saved/${id}`, {
      method: 'DELETE',
      headers: authHeaders(),
    })
    if (!res.ok) {
      const body: unknown = await res.json().catch(() => null)
      return { ok: false, error: serverMessage(body, `Could not delete the track (HTTP ${res.status})`) }
    }
    return { ok: true }
  } catch {
    return { ok: false, error: 'Backend is not reachable.' }
  }
}
