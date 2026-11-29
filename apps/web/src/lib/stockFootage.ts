/**
 * Batch 19 (2026-11-29): Stock Footage API client.
 * GET/PATCH /api/v1/stock-footage and POST /api/v1/stock-footage/test.
 * The API key is NEVER returned by the backend (the page only knows
 * it is saved); it is only ever sent when the user types a new one.
 * Pexels is free with a key (pexels.com/api — one free key per
 * account). The key is used ONLY to fetch stock footage for B-roll;
 * without one, B-roll jobs render without stock and the job note
 * says so.
 */
import { API_URL, getToken } from './api'

export interface StockFootageSettings {
  provider: 'pexels'
  /** True when a key is stored — the value itself is never sent. */
  api_key_saved: boolean
  enabled: boolean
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

/** GET /api/v1/stock-footage — null when nothing is saved yet. */
export async function getStockFootage(): Promise<StockFootageSettings | null> {
  const res = await authed('/stock-footage')
  if (!res.ok) throw new Error(`Stock footage settings could not be loaded (HTTP ${res.status}).`)
  const body = (await res.json()) as { stock_footage?: StockFootageSettings | null }
  return body.stock_footage ?? null
}

export interface SaveStockFootageInput {
  /** Omit (empty) to keep the stored key. */
  api_key: string
  enabled: boolean
}

/** PATCH /api/v1/stock-footage — returns the saved settings (no key). */
export async function saveStockFootage(
  input: SaveStockFootageInput,
): Promise<{ ok: boolean; settings?: StockFootageSettings; error?: string }> {
  try {
    const res = await authed('/stock-footage', {
      method: 'PATCH',
      body: JSON.stringify(input),
    })
    const body = (await res.json().catch(() => null)) as {
      stock_footage?: StockFootageSettings
      message?: string
    } | null
    if (!res.ok) {
      return { ok: false, error: body?.message ?? `HTTP ${res.status}` }
    }
    return { ok: true, settings: body?.stock_footage }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Could not reach the backend.' }
  }
}

/**
 * POST /api/v1/stock-footage/test — the backend really searches
 * Pexels for "nature" with the saved key and reports the real
 * outcome (a 401 means the key is wrong). Never a fake "OK".
 */
export async function testStockFootage(): Promise<{ ok: boolean; message: string }> {
  try {
    const res = await authed('/stock-footage/test', { method: 'POST', body: '{}' })
    const body = (await res.json().catch(() => null)) as { ok?: boolean; message?: string } | null
    return {
      ok: res.ok && body?.ok === true,
      message: body?.message ?? (res.ok ? 'Connected.' : `HTTP ${res.status}`),
    }
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : 'Could not reach the backend.' }
  }
}
