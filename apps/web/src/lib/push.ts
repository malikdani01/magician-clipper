/**
 * Web Push notifications API client + browser subscribe flow.
 *
 * The browser subscribes through the service worker
 * (pushManager.subscribe with the server's VAPID public key) and
 * hands the endpoint + encryption keys to the backend; the server
 * pushes to those endpoints when the user's jobs change state.
 * Nothing here is faked: if the browser cannot do push, if
 * permission is denied, or if the server has no VAPID keys, the
 * caller gets the honest reason instead of a pretend "ON" state.
 */

import { API_URL, getToken } from './api'

export interface PushSubscriptionInfo {
  id: number
  endpoint: string
  label: string | null
  user_agent: string | null
  created_at: string | null
}

function authHeaders(): Record<string, string> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  const token = getToken()
  if (token) headers['Authorization'] = `Bearer ${token}`
  return headers
}

export type PushSupport =
  | { supported: true }
  | { supported: false; reason: 'unsupported' | 'insecure' }

/** Is Web Push even possible in this browser / context? */
export function pushSupport(): PushSupport {
  if (
    typeof window === 'undefined' ||
    !('serviceWorker' in navigator) ||
    !('PushManager' in window) ||
    !('Notification' in window)
  ) {
    return { supported: false, reason: 'unsupported' }
  }
  if (!window.isSecureContext) {
    return { supported: false, reason: 'insecure' }
  }
  return { supported: true }
}

export type PushState =
  | { status: 'unsupported' }
  | { status: 'not-configured' }
  | { status: 'denied' }
  | { status: 'off' }
  | {
      status: 'on'
      mine: PushSubscriptionInfo | null
      others: PushSubscriptionInfo[]
    }
  | { status: 'error'; message: string }

/** GET /api/v1/push/vapid-public-key — null when not configured. */
export async function getVapidPublicKey(): Promise<string | null> {
  if (!getToken()) return null
  try {
    const res = await fetch(`${API_URL}/push/vapid-public-key`, {
      headers: authHeaders(),
    })
    if (res.status === 503) return null
    if (!res.ok) return null
    const body = (await res.json()) as { public_key?: string }
    return typeof body.public_key === 'string' && body.public_key !== ''
      ? body.public_key
      : null
  } catch {
    return null
  }
}

/** GET /api/v1/push/subscriptions — mine, newest first. */
export async function listPushSubscriptions(): Promise<PushSubscriptionInfo[]> {
  if (!getToken()) return []
  try {
    const res = await fetch(`${API_URL}/push/subscriptions`, {
      headers: authHeaders(),
    })
    if (!res.ok) return []
    const body = (await res.json()) as {
      subscriptions?: PushSubscriptionInfo[]
    }
    return Array.isArray(body.subscriptions) ? body.subscriptions : []
  } catch {
    return []
  }
}

/** DELETE /api/v1/push/subscriptions/{id} — remove one of mine. */
export async function deletePushSubscription(id: number): Promise<boolean> {
  if (!getToken()) return false
  try {
    const res = await fetch(`${API_URL}/push/subscriptions/${id}`, {
      method: 'DELETE',
      headers: authHeaders(),
    })
    return res.ok
  } catch {
    return false
  }
}

/**
 * The full state the Settings toggle needs: support, server
 * configuration, browser permission, and whether THIS browser is
 * currently subscribed (matched against the server list by
 * endpoint). A state of 'on' always means a live browser
 * subscription exists AND the server has the matching row.
 */
export async function getPushState(): Promise<PushState> {
  const support = pushSupport()
  if (!support.supported) return { status: 'unsupported' }

  const publicKey = await getVapidPublicKey()
  if (publicKey === null) return { status: 'not-configured' }

  if (Notification.permission === 'denied') return { status: 'denied' }

  try {
    const registration = await navigator.serviceWorker.getRegistration()
    const browserSub = (await registration?.pushManager.getSubscription()) ?? null
    const serverSubs = await listPushSubscriptions()
    if (browserSub === null) {
      return { status: 'off' }
    }
    const mine =
      serverSubs.find((s) => s.endpoint === browserSub.endpoint) ?? null
    if (mine === null) {
      // Browser thinks it is subscribed but the server has no row
      // (keys rotated, DB reset, or an old install) — treat as off
      // so the toggle offers a clean re-subscribe.
      return { status: 'off' }
    }
    return {
      status: 'on',
      mine,
      others: serverSubs.filter((s) => s.id !== mine.id),
    }
  } catch {
    return { status: 'error', message: 'Could not check notification state.' }
  }
}

function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4)
  const base64url = (base64 + padding).replace(/-/g, '+').replace(/_/g, '/')
  const raw = window.atob(base64url)
  const out = new Uint8Array(new ArrayBuffer(raw.length))
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

function deviceLabel(): string {
  const ua = navigator.userAgent
  const os = /Android/i.test(ua)
    ? 'Android'
    : /iPhone|iPad|iPod/i.test(ua)
      ? 'iOS'
      : /Windows/i.test(ua)
        ? 'Windows'
        : /Macintosh/i.test(ua)
          ? 'macOS'
          : 'Desktop'
  const browser = /Edg/i.test(ua)
    ? 'Edge'
    : /Chrome/i.test(ua)
      ? 'Chrome'
      : /Firefox/i.test(ua)
        ? 'Firefox'
        : /Safari/i.test(ua)
          ? 'Safari'
          : 'Browser'
  return `${os} · ${browser}`
}

/**
 * Turn notifications ON for this browser. Requests the browser
 * permission (only the user can grant it — this cannot be
 * auto-enabled), subscribes through the service worker, and stores
 * the subscription on the server. Returns the state afterwards.
 * Throws an Error with a human-readable reason when it cannot be
 * done — the UI shows that reason, never a fake "ON".
 */
export async function enablePush(): Promise<PushState> {
  const support = pushSupport()
  if (!support.supported) return { status: 'unsupported' }

  const publicKey = await getVapidPublicKey()
  if (publicKey === null) return { status: 'not-configured' }

  if (Notification.permission === 'denied') return { status: 'denied' }

  if (Notification.permission === 'default') {
    const permission = await Notification.requestPermission()
    if (permission !== 'granted') return { status: 'denied' }
  }

  const registration =
    (await navigator.serviceWorker.getRegistration()) ??
    (await navigator.serviceWorker.register('/sw.js'))
  const subscription = await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(publicKey),
  })
  const json = subscription.toJSON()

  const res = await fetch(`${API_URL}/push/subscriptions`, {
    method: 'POST',
    headers: { ...authHeaders(), 'Content-Type': 'application/json' },
    body: JSON.stringify({
      endpoint: subscription.endpoint,
      keys: { p256dh: json.keys?.p256dh, auth: json.keys?.auth },
      label: deviceLabel(),
    }),
  })
  if (!res.ok) {
    // The browser subscription exists but the server refused it —
    // undo the browser side so the two never drift apart.
    await subscription.unsubscribe().catch(() => undefined)
    throw new Error('The server could not save this subscription.')
  }
  return getPushState()
}

/**
 * Turn notifications OFF for this browser: unsubscribe in the
 * browser AND delete the server row. Returns the state afterwards.
 */
export async function disablePush(): Promise<PushState> {
  try {
    const registration = await navigator.serviceWorker.getRegistration()
    const browserSub = (await registration?.pushManager.getSubscription()) ?? null
    if (browserSub !== null) {
      const endpoint = browserSub.endpoint
      await browserSub.unsubscribe().catch(() => undefined)
      await fetch(`${API_URL}/push/subscriptions/unsubscribe`, {
        method: 'POST',
        headers: { ...authHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ endpoint }),
      }).catch(() => undefined)
    }
  } catch {
    // Best effort — the state check below reports the truth.
  }
  return getPushState()
}
