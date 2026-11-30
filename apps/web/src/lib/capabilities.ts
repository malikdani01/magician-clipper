/**
 * Batch 23 (2026-11-30): capabilities client.
 * GET /api/v1/capabilities — what this server can actually do.
 *
 * 4K export and AI upscaling need a bigger server / GPU; eye-contact
 * correction needs its model. The backend reports each capability
 * with an honest reason when it is off — the wizard shows that
 * reason instead of a working-looking control that would fail.
 * No capability is ever invented here: a failed load throws, and
 * the caller treats every capability as unavailable with a
 * "could not be checked" reason.
 */
import { API_URL, getToken } from './api'

export interface Capabilities {
  export_4k: boolean
  export_4k_reason: string | null
  ai_upscale: boolean
  ai_upscale_reason: string | null
  eye_contact_correction: boolean
  eye_contact_correction_reason: string | null
  avatar_providers: string[]
}

/** GET /api/v1/capabilities. Throws on failure — never a fake "all on". */
export async function getCapabilities(): Promise<Capabilities> {
  const token = getToken()
  const res = await fetch(`${API_URL}/capabilities`, {
    headers: {
      Accept: 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    signal: AbortSignal.timeout(15000),
  })
  if (!res.ok) {
    throw new Error(`Capabilities could not be loaded (HTTP ${res.status}).`)
  }
  const body = (await res.json()) as Partial<Capabilities> & {
    capabilities?: Partial<Capabilities>
  }
  const raw = body.capabilities ?? body
  return {
    export_4k: raw.export_4k === true,
    export_4k_reason:
      typeof raw.export_4k_reason === 'string' ? raw.export_4k_reason : null,
    ai_upscale: raw.ai_upscale === true,
    ai_upscale_reason:
      typeof raw.ai_upscale_reason === 'string' ? raw.ai_upscale_reason : null,
    eye_contact_correction: raw.eye_contact_correction === true,
    eye_contact_correction_reason:
      typeof raw.eye_contact_correction_reason === 'string'
        ? raw.eye_contact_correction_reason
        : null,
    avatar_providers: Array.isArray(raw.avatar_providers)
      ? raw.avatar_providers
          .map((p) =>
            typeof p === 'string'
              ? p
              : p && typeof p === 'object' && typeof (p as { id?: unknown }).id === 'string'
                ? (p as { id: string }).id
                : null,
          )
          .filter((p): p is string => p !== null)
      : [],
  }
}
