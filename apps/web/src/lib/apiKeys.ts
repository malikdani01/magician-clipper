/**
 * Batch 20 (2026-11-29): API Keys client.
 * GET/POST/DELETE /api/v1/api-keys. Keys are Sanctum tokens with
 * explicit scopes ("public:<label>") for the public API.
 *
 * The plaintext key is returned EXACTLY ONCE, in the create
 * response — the page must show it immediately and warn the user
 * to copy it, because it can never be retrieved again. List and
 * revoke never touch a key value; login tokens are never listed
 * or revoked here.
 */
import { API_URL, getToken } from './api'

export const API_KEY_SCOPES = ['projects:read', 'jobs:read', 'jobs:create', 'clips:read'] as const
export type ApiKeyScope = (typeof API_KEY_SCOPES)[number]

export const API_KEY_SCOPE_LABELS: Record<ApiKeyScope, string> = {
  'projects:read': 'Read projects',
  'jobs:read': 'Read jobs',
  'jobs:create': 'Create jobs',
  'clips:read': 'Read clips',
}

export interface ApiKey {
  id: number
  name: string
  scopes: string[]
  last_used_at: string | null
  created_at: string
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

/** GET /api/v1/api-keys — never contains a key value. */
export async function listApiKeys(): Promise<ApiKey[]> {
  const res = await authed('/api-keys')
  if (!res.ok) throw new Error(`API keys could not be loaded (HTTP ${res.status}).`)
  const body = (await res.json()) as { api_keys?: ApiKey[] }
  return body.api_keys ?? []
}

export interface CreateApiKeyResult {
  ok: boolean
  key?: ApiKey
  /** The plaintext key — shown exactly once. */
  plainTextToken?: string
  error?: string
}

/** POST /api/v1/api-keys — returns the plaintext key once. */
export async function createApiKey(
  name: string,
  scopes: ApiKeyScope[],
): Promise<CreateApiKeyResult> {
  try {
    const res = await authed('/api-keys', {
      method: 'POST',
      body: JSON.stringify({ name, scopes }),
    })
    const body = (await res.json().catch(() => null)) as {
      api_key?: ApiKey
      plain_text_token?: string
      message?: string
    } | null
    if (!res.ok) {
      return { ok: false, error: body?.message ?? `HTTP ${res.status}` }
    }
    return { ok: true, key: body?.api_key, plainTextToken: body?.plain_text_token }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Could not reach the backend.' }
  }
}

/** DELETE /api/v1/api-keys/{id} — the key stops working immediately. */
export async function revokeApiKey(id: number): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await authed(`/api-keys/${id}`, { method: 'DELETE' })
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { message?: string } | null
      return { ok: false, error: body?.message ?? `HTTP ${res.status}` }
    }
    return { ok: true }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Could not reach the backend.' }
  }
}
