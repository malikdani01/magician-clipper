/**
 * Posting schedule API client — GET/POST/PATCH /api/v1/scheduled-posts.
 * Scheduling side ONLY — no auto-posting anywhere in this app: a row
 * records the user's own plan to post a Ready clip on a platform at
 * a future time. The user posts it themselves (from their phone)
 * and then marks it Posted, or Cancels it.
 */

import { API_URL, getToken } from './api'

export type ScheduledPostPlatform = 'tiktok' | 'instagram'
export type ScheduledPostStatus = 'scheduled' | 'posted' | 'cancelled'

export interface ScheduledPost {
  id: number
  clip_id: number
  clip_title: string | null
  job_id: number | null
  platform: ScheduledPostPlatform
  scheduled_at: string
  status: ScheduledPostStatus
  created_at: string
  updated_at: string
}

export type ScheduledPostResult =
  | { ok: true; post: ScheduledPost }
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
  }
  return fallback
}

/** GET /api/v1/scheduled-posts — my queue, earliest first.
 * `status` filters; `jobId` limits to one job's clips; `upcoming`
 * returns only the single next scheduled post (or none). */
export async function listScheduledPosts(opts?: {
  status?: ScheduledPostStatus
  jobId?: number
  upcoming?: boolean
}): Promise<ScheduledPost[]> {
  if (!getToken()) return []
  try {
    const params = new URLSearchParams()
    if (opts?.status) params.set('status', opts.status)
    if (opts?.jobId != null) params.set('job_id', String(opts.jobId))
    if (opts?.upcoming) params.set('upcoming', '1')
    const res = await fetch(
      `${API_URL}/scheduled-posts${params.toString() ? `?${params}` : ''}`,
      { headers: authHeaders() },
    )
    if (!res.ok) return []
    const body = (await res.json()) as { scheduled_posts?: ScheduledPost[] }
    return Array.isArray(body.scheduled_posts) ? body.scheduled_posts : []
  } catch {
    return []
  }
}

/** POST /api/v1/scheduled-posts — schedule one Ready clip. */
export async function createScheduledPost(
  clipId: number,
  platform: ScheduledPostPlatform,
  scheduledAt: string,
): Promise<ScheduledPostResult> {
  if (!getToken()) return { ok: false, error: 'Sign in to schedule a post.' }
  try {
    const res = await fetch(`${API_URL}/scheduled-posts`, {
      method: 'POST',
      headers: { ...authHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ clip_id: clipId, platform, scheduled_at: scheduledAt }),
    })
    const body: unknown = await res.json().catch(() => null)
    if (!res.ok) {
      return {
        ok: false,
        error: serverMessage(body, `Could not schedule the post (HTTP ${res.status})`),
        status: res.status,
      }
    }
    const post = (body as { scheduled_post?: ScheduledPost }).scheduled_post
    if (!post || typeof post.id !== 'number') {
      return { ok: false, error: 'The server did not return the scheduled post.' }
    }
    return { ok: true, post }
  } catch {
    return { ok: false, error: 'Backend is not reachable.' }
  }
}

/** PATCH /api/v1/scheduled-posts/{id} — reschedule and/or mark
 * Posted / Cancelled. Only a row still 'scheduled' can change. */
export async function updateScheduledPost(
  id: number,
  patch: { scheduled_at?: string; status?: ScheduledPostStatus },
): Promise<ScheduledPostResult> {
  if (!getToken()) return { ok: false, error: 'Sign in to change a scheduled post.' }
  try {
    const res = await fetch(`${API_URL}/scheduled-posts/${id}`, {
      method: 'PATCH',
      headers: { ...authHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    })
    const body: unknown = await res.json().catch(() => null)
    if (!res.ok) {
      return {
        ok: false,
        error: serverMessage(body, `Could not update the scheduled post (HTTP ${res.status})`),
        status: res.status,
      }
    }
    const post = (body as { scheduled_post?: ScheduledPost }).scheduled_post
    if (!post || typeof post.id !== 'number') {
      return { ok: false, error: 'The server did not return the scheduled post.' }
    }
    return { ok: true, post }
  } catch {
    return { ok: false, error: 'Backend is not reachable.' }
  }
}
