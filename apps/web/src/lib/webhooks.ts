/**
 * Batch 20 (2026-11-29): Webhooks client.
 * GET/POST/PATCH/DELETE /api/v1/webhooks + GET deliveries.
 *
 * A subscription is a URL + the events it wants (job.ready /
 * job.failed / clip.ready). The signing secret is returned EXACTLY
 * ONCE, at creation — the page must show it immediately, because
 * it can never be retrieved again. Every delivery is HMAC-SHA256
 * signed with it (X-Magician-Signature). The delivery log is the
 * honest record: one row per attempt, real HTTP status or error.
 */
import { API_URL, getToken } from './api'

export const WEBHOOK_EVENTS = ['job.ready', 'job.failed', 'clip.ready'] as const
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number]

export const WEBHOOK_EVENT_LABELS: Record<WebhookEvent, string> = {
  'job.ready': 'Job ready — a job finished with clips',
  'job.failed': 'Job failed — a job failed',
  'clip.ready': 'Clip ready — a clip was rendered',
}

export interface WebhookSubscription {
  id: number
  url: string
  events: string[]
  active: boolean
  secret_saved: boolean
  last_delivery_at: string | null
  created_at: string
}

export interface WebhookDelivery {
  id: number
  event: string
  job_id: number | null
  clip_id: number | null
  attempt: number
  status_code: number | null
  response_body: string | null
  error: string | null
  delivered_at: string | null
}

async function authed(path: string, init?: RequestInit): Promise<Response> {
  const token = getToken()
  return fetch(`${API_URL}${path}`, {
    ...init,
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init?.headers ?? {}),
    },
  })
}

/** GET /api/v1/webhooks — never contains a secret. */
export async function listWebhooks(): Promise<WebhookSubscription[]> {
  const res = await authed('/webhooks')
  if (!res.ok) throw new Error(`Webhooks could not be loaded (HTTP ${res.status}).`)
  const body = (await res.json()) as { webhooks?: WebhookSubscription[] }
  return body.webhooks ?? []
}

export interface CreateWebhookResult {
  ok: boolean
  webhook?: WebhookSubscription
  /** The signing secret — shown exactly once. */
  secret?: string
  error?: string
}

/** POST /api/v1/webhooks — returns the signing secret once. */
export async function createWebhook(
  url: string,
  events: WebhookEvent[],
): Promise<CreateWebhookResult> {
  try {
    const res = await authed('/webhooks', {
      method: 'POST',
      body: JSON.stringify({ url, events }),
    })
    const body = (await res.json().catch(() => null)) as {
      webhook?: WebhookSubscription
      secret?: string
      message?: string
    } | null
    if (!res.ok) {
      return { ok: false, error: body?.message ?? `HTTP ${res.status}` }
    }
    return { ok: true, webhook: body?.webhook, secret: body?.secret }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Could not reach the backend.' }
  }
}

export async function updateWebhook(
  id: number,
  input: { url?: string; events?: WebhookEvent[]; active?: boolean },
): Promise<{ ok: boolean; webhook?: WebhookSubscription; error?: string }> {
  try {
    const res = await authed(`/webhooks/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    })
    const body = (await res.json().catch(() => null)) as {
      webhook?: WebhookSubscription
      message?: string
    } | null
    if (!res.ok) {
      return { ok: false, error: body?.message ?? `HTTP ${res.status}` }
    }
    return { ok: true, webhook: body?.webhook }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Could not reach the backend.' }
  }
}

export async function deleteWebhook(id: number): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await authed(`/webhooks/${id}`, { method: 'DELETE' })
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { message?: string } | null
      return { ok: false, error: body?.message ?? `HTTP ${res.status}` }
    }
    return { ok: true }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Could not reach the backend.' }
  }
}

/** GET /api/v1/webhooks/{id}/deliveries — the delivery log. */
export async function listWebhookDeliveries(id: number): Promise<WebhookDelivery[]> {
  const res = await authed(`/webhooks/${id}/deliveries`)
  if (!res.ok) throw new Error(`Deliveries could not be loaded (HTTP ${res.status}).`)
  const body = (await res.json()) as { data?: WebhookDelivery[] }
  return body.data ?? []
}
