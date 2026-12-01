/**
 * Batch 25 (2026-12-01): Channel watch API client.
 * GET/POST/PATCH/DELETE /api/v1/channel-watches (+ /{id} and
 * /{id}/check) — watch a YouTube channel or TikTok profile; the
 * server checks it on an interval and auto-creates a job when a
 * new video uploads (never a duplicate for the same video).
 *
 * YouTube detection is real (public RSS); TikTok detection goes
 * through tikwm and is honestly limited from this server — a watch
 * whose checks cannot reach TikTok records the exact error on the
 * row (last_error) instead of guessing.
 */
import { API_URL, getToken } from './api'

export interface ChannelWatch {
  id: number
  platform: 'youtube' | 'tiktok'
  channel_url: string
  channel_ref: string
  channel_title: string | null
  status: 'active' | 'paused'
  check_interval_minutes: number
  last_seen_video_id: string | null
  last_seen_video_title: string | null
  last_checked_at: string | null
  last_error: string | null
  detections_count: number
  created_at: string
  updated_at: string
}

export interface ChannelWatchDetection {
  id: number
  video_id: string
  video_title: string | null
  video_url: string
  job_id: number | null
  created_at: string
}

export type ChannelWatchResult =
  | { ok: true; watch: ChannelWatch }
  | { ok: false; error: string; status?: number }

export interface ChannelWatchCheck {
  checked: boolean
  created_job_id: number | null
  reason: string
  video_id: string | null
}

export type ChannelWatchCheckResult =
  | { ok: true; result: ChannelWatchCheck }
  | { ok: false; error: string; status?: number }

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

export async function listChannelWatches(): Promise<ChannelWatch[]> {
  if (!getToken()) return []
  try {
    const res = await fetch(`${API_URL}/channel-watches`, { headers: authHeaders() })
    if (!res.ok) return []
    const body = (await res.json()) as { watches?: ChannelWatch[] }
    return Array.isArray(body.watches) ? body.watches : []
  } catch {
    return []
  }
}

export interface CreateChannelWatchInput {
  channel_url: string
  project_id: number
  platform: 'tiktok' | 'instagram'
  aspect_ratio: '9:16' | '16:9' | '1:1' | '4:5'
  clip_count: number
  duration_mode: 'exact' | 'minimum' | 'maximum' | 'min_max'
  duration_seconds: number
  duration_min_seconds?: number | null
  duration_max_seconds?: number | null
  captions_enabled?: boolean
  check_interval_minutes?: number
}

export async function createChannelWatch(input: CreateChannelWatchInput): Promise<ChannelWatchResult> {
  if (!getToken()) return { ok: false, error: 'Sign in to watch a channel.' }
  try {
    const res = await fetch(`${API_URL}/channel-watches`, {
      method: 'POST',
      headers: { ...authHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    })
    const body: unknown = await res.json().catch(() => null)
    if (!res.ok) {
      return { ok: false, error: serverMessage(body, `Could not create the watch (HTTP ${res.status})`), status: res.status }
    }
    const watch = (body as { watch?: ChannelWatch }).watch
    if (!watch || typeof watch.id !== 'number') {
      return { ok: false, error: 'The server did not return the watch.' }
    }
    return { ok: true, watch }
  } catch {
    return { ok: false, error: 'Backend is not reachable.' }
  }
}

export async function getChannelWatch(
  id: number,
): Promise<{ ok: true; watch: ChannelWatch; detections: ChannelWatchDetection[] } | { ok: false; error: string }> {
  if (!getToken()) return { ok: false, error: 'Sign in to open a watch.' }
  try {
    const res = await fetch(`${API_URL}/channel-watches/${id}`, { headers: authHeaders() })
    const body: unknown = await res.json().catch(() => null)
    if (!res.ok) {
      return { ok: false, error: serverMessage(body, `Could not open the watch (HTTP ${res.status})`) }
    }
    const data = body as { watch?: ChannelWatch; detections?: ChannelWatchDetection[] }
    if (!data.watch) return { ok: false, error: 'The server did not return the watch.' }
    return { ok: true, watch: data.watch, detections: Array.isArray(data.detections) ? data.detections : [] }
  } catch {
    return { ok: false, error: 'Backend is not reachable.' }
  }
}

export async function checkChannelWatch(id: number): Promise<ChannelWatchCheckResult> {
  if (!getToken()) return { ok: false, error: 'Sign in to check a watch.' }
  try {
    const res = await fetch(`${API_URL}/channel-watches/${id}/check`, {
      method: 'POST',
      headers: authHeaders(),
    })
    const body: unknown = await res.json().catch(() => null)
    if (!res.ok) {
      return { ok: false, error: serverMessage(body, `Could not check the watch (HTTP ${res.status})`), status: res.status }
    }
    const result = (body as { result?: ChannelWatchCheck }).result
    if (!result) return { ok: false, error: 'The server did not return a check result.' }
    return { ok: true, result }
  } catch {
    return { ok: false, error: 'Backend is not reachable.' }
  }
}

export async function updateChannelWatch(
  id: number,
  patch: { status?: 'active' | 'paused'; check_interval_minutes?: number },
): Promise<ChannelWatchResult> {
  if (!getToken()) return { ok: false, error: 'Sign in to update a watch.' }
  try {
    const res = await fetch(`${API_URL}/channel-watches/${id}`, {
      method: 'PATCH',
      headers: { ...authHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    })
    const body: unknown = await res.json().catch(() => null)
    if (!res.ok) {
      return { ok: false, error: serverMessage(body, `Could not update the watch (HTTP ${res.status})`), status: res.status }
    }
    const watch = (body as { watch?: ChannelWatch }).watch
    if (!watch || typeof watch.id !== 'number') {
      return { ok: false, error: 'The server did not return the watch.' }
    }
    return { ok: true, watch }
  } catch {
    return { ok: false, error: 'Backend is not reachable.' }
  }
}

export async function deleteChannelWatch(id: number): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!getToken()) return { ok: false, error: 'Sign in to delete a watch.' }
  try {
    const res = await fetch(`${API_URL}/channel-watches/${id}`, {
      method: 'DELETE',
      headers: authHeaders(),
    })
    const body: unknown = await res.json().catch(() => null)
    if (!res.ok) {
      return { ok: false, error: serverMessage(body, `Could not delete the watch (HTTP ${res.status})`) }
    }
    return { ok: true }
  } catch {
    return { ok: false, error: 'Backend is not reachable.' }
  }
}
