/** Small formatting helpers shared by pages. */

/** Format a byte count as a human-readable size, e.g. 70.3 MB. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B'
  if (bytes === 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)))
  const value = bytes / Math.pow(1024, i)
  return `${value >= 100 ? Math.round(value) : value.toFixed(1)} ${units[i]}`
}

/** Format seconds as mm:ss or hh:mm:ss. Returns '—' for unknown durations. */
export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '—'
  const total = Math.floor(seconds)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const mm = h > 0 ? String(m).padStart(2, '0') : String(m)
  const ss = String(s).padStart(2, '0')
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`
}

/**
 * Parse a time the user typed as mm:ss (or plain seconds, e.g.
 * "90") into seconds. Returns null for anything unparseable —
 * the caller shows the error, never guesses. Batch 18 (2026-11-28):
 * the manual window picker.
 */
export function parseMmss(value: string): number | null {
  const text = value.trim()
  if (!text) return null
  if (!text.includes(':')) {
    const n = Number(text)
    return Number.isFinite(n) && n >= 0 ? n : null
  }
  const parts = text.split(':')
  if (parts.length !== 2) return null
  const m = Number(parts[0])
  const s = Number(parts[1])
  if (!Number.isFinite(m) || !Number.isFinite(s) || m < 0 || s < 0 || s >= 60) return null
  return m * 60 + s
}
