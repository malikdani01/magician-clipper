/**
 * Batch 23 (2026-11-30): avatars client.
 * GET/POST/DELETE /api/v1/avatars, GET /api/v1/avatars/options,
 * GET/PATCH /api/v1/settings/avatar-provider,
 * POST /api/v1/settings/avatar-provider/test.
 *
 * Avatars are the user's AI presenter faces (name + provider +
 * the provider's avatar id). The provider API key is NEVER
 * returned by the backend — the page only knows one is saved
 * (has_key); it is only ever sent when the user types a new one.
 * No avatar is ever invented here; an empty list is shown honestly
 * as empty, and a failed load is shown as an error.
 */
import { API_URL, getToken } from './api'

export interface Avatar {
  id: number | string
  name: string
  provider: string
  provider_avatar_id: string | null
  preview_url: string | null
  created_at: string | null
}

export interface AvatarOption {
  id: string
  label: string
  provider: string
  /** True when the provider is configured (a key is saved for it). */
  configured?: boolean
}

/**
 * Avatar-provider key settings. The key value itself is write-only
 * and is never returned — only whether one is saved.
 */
export interface AvatarProviderSettings {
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

function asAvatar(raw: unknown): Avatar | null {
  if (!raw || typeof raw !== 'object') return null
  const a = raw as Record<string, unknown>
  if ((typeof a.id !== 'number' && typeof a.id !== 'string') || typeof a.name !== 'string') {
    return null
  }
  return {
    id: a.id,
    name: a.name,
    provider: typeof a.provider === 'string' ? a.provider : 'unknown',
    provider_avatar_id:
      typeof a.provider_avatar_id === 'string'
        ? a.provider_avatar_id
        : typeof a.avatar_id === 'string'
          ? a.avatar_id
          : null,
    preview_url:
      typeof a.preview_url === 'string'
        ? a.preview_url
        : typeof a.sample_url === 'string'
          ? a.sample_url
          : null,
    created_at: typeof a.created_at === 'string' ? a.created_at : null,
  }
}

/** GET /api/v1/avatars — the user's avatars, newest first. */
export async function listAvatars(): Promise<Avatar[]> {
  const res = await authed('/avatars')
  if (!res.ok) throw new Error(`Avatars could not be loaded (HTTP ${res.status}).`)
  const body = (await res.json()) as { avatars?: unknown[]; data?: unknown[] } | unknown[]
  const rows = Array.isArray(body) ? body : (body.avatars ?? body.data ?? [])
  return rows.map(asAvatar).filter((a): a is Avatar => a !== null)
}

/** GET /api/v1/avatars/options — the provider avatars to pick from.
 * The server answers {providers: [{id, label, capabilities,
 * configured}]} — a provider list, not per-avatar options; each
 * provider id is what the create form sends as `provider`. */
export async function listAvatarOptions(): Promise<AvatarOption[]> {
  const res = await authed('/avatars/options')
  if (!res.ok) throw new Error(`Avatar options could not be loaded (HTTP ${res.status}).`)
  const body = (await res.json()) as {
    options?: unknown[]
    avatars?: unknown[]
    providers?: unknown[]
    data?: unknown[]
  } | unknown[]
  const rows = Array.isArray(body)
    ? body
    : (body.providers ?? body.options ?? body.avatars ?? body.data ?? [])
  return rows
    .map((raw) => {
      if (!raw || typeof raw !== 'object') return null
      const o = raw as Record<string, unknown>
      const id = typeof o.id === 'string' ? o.id : typeof o.provider_avatar_id === 'string' ? o.provider_avatar_id : null
      if (!id) return null
      return {
        id,
        label: typeof o.label === 'string' ? o.label : typeof o.name === 'string' ? o.name : id,
        provider:
          typeof o.provider === 'string' ? o.provider : id,
        configured: typeof o.configured === 'boolean' ? o.configured : undefined,
      } as AvatarOption
    })
    .filter((o): o is AvatarOption => o !== null)
}

export interface CreateAvatarResult {
  ok: boolean
  avatar?: Avatar
  error?: string
}

/** POST /api/v1/avatars — add one (name + provider + provider avatar id). */
export async function createAvatar(
  name: string,
  provider: string,
  providerAvatarId: string,
): Promise<CreateAvatarResult> {
  try {
    const res = await authed('/avatars', {
      method: 'POST',
      body: JSON.stringify({
        name,
        provider,
        provider_avatar_id: providerAvatarId,
      }),
    })
    const body = (await res.json().catch(() => null)) as {
      avatar?: unknown
      message?: string
    } | null
    if (!res.ok) {
      return { ok: false, error: serverMessage(body, `HTTP ${res.status}`) }
    }
    const avatar = asAvatar(body?.avatar ?? body)
    return avatar ? { ok: true, avatar } : { ok: true }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Could not reach the backend.' }
  }
}

/** DELETE /api/v1/avatars/{id} — the avatar stops being pickable immediately. */
export async function deleteAvatar(id: number | string): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await authed(`/avatars/${encodeURIComponent(String(id))}`, { method: 'DELETE' })
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { message?: string } | null
      return { ok: false, error: serverMessage(body, `HTTP ${res.status}`) }
    }
    return { ok: true }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Could not reach the backend.' }
  }
}

/** GET /api/v1/settings/avatar-provider — only whether a key is saved. */
export async function getAvatarProviderSettings(): Promise<AvatarProviderSettings> {
  const res = await authed('/settings/avatar-provider')
  if (!res.ok) {
    throw new Error(`Avatar-provider settings could not be loaded (HTTP ${res.status}).`)
  }
  const body = (await res.json()) as {
    has_key?: boolean
    avatar_provider?: { has_key?: boolean }
    settings?: { has_key?: boolean }
  }
  const hasKey = body.has_key ?? body.avatar_provider?.has_key ?? body.settings?.has_key ?? false
  return { has_key: hasKey === true }
}

export interface SaveAvatarProviderSettingsResult {
  ok: boolean
  settings?: AvatarProviderSettings
  error?: string
}

/** PATCH /api/v1/settings/avatar-provider — save a new key (write-only). */
export async function saveAvatarProviderSettings(
  apiKey: string,
): Promise<SaveAvatarProviderSettingsResult> {
  try {
    const res = await authed('/settings/avatar-provider', {
      method: 'PATCH',
      body: JSON.stringify({ api_key: apiKey }),
    })
    const body = (await res.json().catch(() => null)) as {
      has_key?: boolean
      avatar_provider?: { has_key?: boolean }
      message?: string
    } | null
    if (!res.ok) {
      return { ok: false, error: serverMessage(body, `HTTP ${res.status}`) }
    }
    const hasKey = body?.has_key ?? body?.avatar_provider?.has_key
    return { ok: true, settings: typeof hasKey === 'boolean' ? { has_key: hasKey } : undefined }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Could not reach the backend.' }
  }
}

/**
 * POST /api/v1/settings/avatar-provider/test — the backend really
 * tries the saved key and reports the real outcome. Never a fake "OK".
 */
export async function testAvatarProviderSettings(): Promise<{ ok: boolean; message: string }> {
  try {
    const res = await authed('/settings/avatar-provider/test', { method: 'POST', body: '{}' })
    const body = (await res.json().catch(() => null)) as { ok?: boolean; message?: string } | null
    return {
      ok: res.ok && body?.ok === true,
      message: serverMessage(body, res.ok ? 'Connected.' : `HTTP ${res.status}`),
    }
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : 'Could not reach the backend.' }
  }
}
