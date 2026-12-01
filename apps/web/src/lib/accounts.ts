/**
 * Connected Accounts API client — GET/PUT/DELETE
 * /api/v1/connected-accounts (+ connect + app-settings).
 *
 * Batch 26 (2026-12-01): TikTok / Instagram via OAuth. There are
 * NO developer apps yet, so until the user saves their own app's
 * Client ID + Client Secret the page shows "not configured" and
 * Connect honestly refuses (422 app_not_configured) — never a fake
 * connected state. Credentials are never returned by the API (the
 * page shows only has_client_id / has_client_secret), and tokens
 * are never in any response here either.
 */

import { API_URL, getToken } from './api'

export type ConnectedPlatform = 'tiktok' | 'instagram'

export interface ConnectedAccount {
  id: number
  platform: ConnectedPlatform
  platform_label: string
  platform_user_id: string | null
  account_name: string | null
  account_handle: string | null
  status: 'connected' | 'token_expired' | 'disconnected'
  has_access_token: boolean
  token_expires_at: string | null
  scopes: string[]
  last_error: string | null
  connected_at: string | null
  created_at: string
  updated_at: string
}

export interface PlatformAppState {
  platform: ConnectedPlatform
  platform_label: string
  has_client_id: boolean
  has_client_secret: boolean
  configured: boolean
  redirect_uri: string
  updated_at: string | null
}

export interface PlatformConnection {
  platform: ConnectedPlatform
  platform_label: string
  account: ConnectedAccount | null
  app: PlatformAppState
}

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

/** GET /api/v1/connected-accounts — one card per platform. */
export async function listConnectedAccounts(): Promise<PlatformConnection[]> {
  if (!getToken()) return []
  try {
    const res = await fetch(`${API_URL}/connected-accounts`, {
      headers: authHeaders(),
    })
    if (!res.ok) return []
    const body = (await res.json()) as { platforms?: PlatformConnection[] }
    return Array.isArray(body.platforms) ? body.platforms : []
  } catch {
    return []
  }
}

export type AppSettingsResult =
  | { ok: true; app: PlatformAppState }
  | { ok: false; error: string; status?: number }

/**
 * PUT /api/v1/connected-accounts/{platform}/app-settings — save
 * the user's own developer-app credentials. A half sent as an
 * empty string is cleared; a half omitted is left as saved.
 */
export async function saveAppSettings(
  platform: ConnectedPlatform,
  input: { client_id?: string; client_secret?: string; clear?: boolean },
): Promise<AppSettingsResult> {
  if (!getToken()) return { ok: false, error: 'Sign in to save app settings.' }
  try {
    const res = await fetch(`${API_URL}/connected-accounts/${platform}/app-settings`, {
      method: 'PUT',
      headers: { ...authHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    })
    const body: unknown = await res.json().catch(() => null)
    if (!res.ok) {
      return {
        ok: false,
        error: serverMessage(body, `Could not save the app settings (HTTP ${res.status})`),
        status: res.status,
      }
    }
    const app = (body as { app?: PlatformAppState }).app
    if (!app) return { ok: false, error: 'The server did not return the app settings.' }
    return { ok: true, app }
  } catch {
    return { ok: false, error: 'Backend is not reachable.' }
  }
}

export type ConnectResult =
  | { ok: true; redirect_url: string }
  | { ok: false; error: string; status?: number }

/** GET /api/v1/connected-accounts/{platform}/connect — the platform authorize URL. */
export async function getConnectUrl(platform: ConnectedPlatform): Promise<ConnectResult> {
  if (!getToken()) return { ok: false, error: 'Sign in to connect an account.' }
  try {
    const res = await fetch(`${API_URL}/connected-accounts/${platform}/connect`, {
      headers: authHeaders(),
    })
    const body: unknown = await res.json().catch(() => null)
    if (!res.ok) {
      return {
        ok: false,
        error: serverMessage(body, `Could not start the connection (HTTP ${res.status})`),
        status: res.status,
      }
    }
    const redirectUrl = (body as { redirect_url?: string }).redirect_url
    if (!redirectUrl) return { ok: false, error: 'The server did not return a connect URL.' }
    return { ok: true, redirect_url: redirectUrl }
  } catch {
    return { ok: false, error: 'Backend is not reachable.' }
  }
}

/** DELETE /api/v1/connected-accounts/{platform} — disconnect (tokens deleted). */
export async function disconnectAccount(
  platform: ConnectedPlatform,
): Promise<{ ok: boolean; error?: string }> {
  if (!getToken()) return { ok: false, error: 'Sign in to disconnect an account.' }
  try {
    const res = await fetch(`${API_URL}/connected-accounts/${platform}`, {
      method: 'DELETE',
      headers: authHeaders(),
    })
    const body: unknown = await res.json().catch(() => null)
    if (!res.ok) {
      return {
        ok: false,
        error: serverMessage(body, `Could not disconnect (HTTP ${res.status})`),
      }
    }
    return { ok: true }
  } catch {
    return { ok: false, error: 'Backend is not reachable.' }
  }
}
