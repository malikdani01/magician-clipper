/**
 * Batch 25 (2026-12-01): Best time to post API client.
 * GET /api/v1/best-time-to-post — per-platform posting windows.
 *
 * The guidance is GENERAL (labelled as such on the page): no
 * analytics is connected, so per-account learning does not exist
 * yet — the server says personalised:false with the reason
 * analytics_not_connected, and the page shows "Not connected yet"
 * for the per-account section instead of inventing numbers.
 */
import { API_URL, getToken } from './api'

export interface BestTimeWindow {
  days: string
  times: string
  note?: string
}

export interface BestTimePlatform {
  platform: 'tiktok' | 'instagram' | 'youtube_shorts'
  label: string
  windows: BestTimeWindow[]
  note: string
}

export type BestTimeResult =
  | {
      ok: true
      timezone: string
      personalised: false
      personalised_reason: string
      platforms: BestTimePlatform[]
    }
  | { ok: false; error: string }

function authHeaders(): Record<string, string> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  const token = getToken()
  if (token) headers['Authorization'] = `Bearer ${token}`
  return headers
}

export async function getBestTimeToPost(): Promise<BestTimeResult> {
  if (!getToken()) return { ok: false, error: 'Sign in to see best times to post.' }
  try {
    const res = await fetch(`${API_URL}/best-time-to-post`, { headers: authHeaders() })
    const body: unknown = await res.json().catch(() => null)
    if (!res.ok) {
      const message =
        body && typeof body === 'object' && typeof (body as { message?: unknown }).message === 'string'
          ? (body as { message: string }).message
          : `Could not load best times (HTTP ${res.status})`
      return { ok: false, error: message }
    }
    const data = body as {
      timezone?: unknown
      personalised?: unknown
      personalised_reason?: unknown
      platforms?: unknown
    }
    return {
      ok: true,
      timezone: typeof data.timezone === 'string' ? data.timezone : 'Asia/Karachi',
      personalised: false,
      personalised_reason:
        typeof data.personalised_reason === 'string' ? data.personalised_reason : 'analytics_not_connected',
      platforms: Array.isArray(data.platforms) ? (data.platforms as BestTimePlatform[]) : [],
    }
  } catch {
    return { ok: false, error: 'Backend is not reachable.' }
  }
}
