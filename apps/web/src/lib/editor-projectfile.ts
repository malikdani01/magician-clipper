/**
 * Studio Editor — project file, version history, sharing (round 5,
 * items 26–30, 53, 58).
 *
 * A project file is the full edit as JSON plus a small meta block.
 * Media files are NOT inside it — on import the user re-selects the
 * source video (same rule as drafts), so a .json never pretends to be
 * a self-contained video. Version history is local autosave snapshots
 * in localStorage (capped at 20, oldest dropped); sharing is
 * file-based (export .json + a copyable summary) with an honest
 * "no server" note — the recipient imports the file.
 */

import {
  blankEdit,
  editDuration,
  migrateEdit,
  newId,
  saveDraft,
  type EditorEdit,
} from './editor-model'

export interface ProjectFileMeta {
  name: string
  savedAt: string
  appVersion: string
  sourceFileName?: string
  sourceDurationSeconds?: number
}

export interface ProjectFile {
  meta: ProjectFileMeta
  edit: EditorEdit
}

const APP_VERSION = 'magician-clipper-studio-editor/round5'

/** Serialize the full edit + meta as a .json string. */
export function serializeProject(
  edit: EditorEdit,
  meta: Omit<ProjectFileMeta, 'savedAt' | 'appVersion'>,
): string {
  const file: ProjectFile = {
    meta: {
      ...meta,
      savedAt: new Date().toISOString(),
      appVersion: APP_VERSION,
    },
    edit: JSON.parse(JSON.stringify(edit)) as EditorEdit,
  }
  return JSON.stringify(file, null, 2)
}

/**
 * Parse a project file. Throws a plain Error on bad JSON, wrong shape
 * or an edit with no segments. The edit is migrated like a draft.
 */
export function parseProjectFile(text: string): ProjectFile {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error('That file is not a valid project file (bad JSON).')
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('That file is not a valid project file.')
  }
  const p = parsed as Partial<ProjectFile>
  if (!p.edit || typeof p.edit !== 'object' || !Array.isArray(p.edit.segments)) {
    throw new Error('That file has no edit in it.')
  }
  const edit = migrateEdit(p.edit as EditorEdit)
  if (edit.segments.length === 0) {
    throw new Error('That project file has no video segments.')
  }
  return {
    meta: {
      name: typeof p.meta?.name === 'string' ? p.meta.name : 'Imported project',
      savedAt: typeof p.meta?.savedAt === 'string' ? p.meta.savedAt : new Date().toISOString(),
      appVersion: typeof p.meta?.appVersion === 'string' ? p.meta.appVersion : 'unknown',
      sourceFileName: p.meta?.sourceFileName,
      sourceDurationSeconds: p.meta?.sourceDurationSeconds,
    },
    edit,
  }
}

/** Download any text content as a file (project .json, .srt, markers…). */
export function downloadTextFile(filename: string, text: string, mime = 'application/json'): void {
  const blob = new Blob([text], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** Download the edit as a .json project file. */
export function downloadProjectFile(
  edit: EditorEdit,
  meta: Omit<ProjectFileMeta, 'savedAt' | 'appVersion'>,
): void {
  const safeName = (meta.name || 'project').replace(/[^A-Za-z0-9-_ ]/g, '').trim().replace(/\s+/g, '-') || 'project'
  downloadTextFile(`${safeName}.clipper.json`, serializeProject(edit, meta))
}

/**
 * One-line human summary of a project (for the file-based share,
 * item 27). States plainly that the recipient must import the file.
 */
export function projectSummaryText(edit: EditorEdit, meta: ProjectFileMeta): string {
  const lines = [
    `Project: ${meta.name}`,
    `Duration: ${editDuration(edit).toFixed(1)}s — ${edit.segments.length} piece(s), ${edit.texts.length} text overlay(s), ${edit.music.length} audio track(s)`,
    `Ratio: ${edit.ratio}`,
    `Saved: ${meta.savedAt}`,
    '',
    'Share note: there is no server — send the .json project file and the recipient imports it (they re-select the source video).',
  ]
  return lines.join('\n')
}

/** Markers / chapters as a plain-text file (item 53). */
export function markersExportText(edit: EditorEdit): string {
  if (!edit.markers || edit.markers.length === 0) return 'No markers in this project.\n'
  const sorted = [...edit.markers].sort((a, b) => a.time - b.time)
  return sorted.map((m) => `${formatMarkerTime(m.time)}  ${m.label}`).join('\n') + '\n'
}

function formatMarkerTime(t: number): string {
  const total = Math.max(0, t)
  const m = Math.floor(total / 60)
  const s = Math.floor(total % 60)
  const cs = Math.floor((total % 1) * 100)
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`
}

// ---------------------------------------------------------------------------
// Version history + autosave (items 28–29)
// ---------------------------------------------------------------------------

export interface ProjectVersion {
  id: string
  savedAt: string
  label: string
  edit: EditorEdit
}

const VERSIONS_KEY_PREFIX = 'magician-clipper.editor-versions.'
const AUTOSAVE_KEY_PREFIX = 'magician-clipper.editor-autosave-at.'
const MAX_VERSIONS = 20

function versionsKey(projectId: string): string {
  return `${VERSIONS_KEY_PREFIX}${projectId}`
}

export function listProjectVersions(projectId: string): ProjectVersion[] {
  try {
    const raw = window.localStorage.getItem(versionsKey(projectId))
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (v): v is ProjectVersion =>
        !!v && typeof v === 'object' && typeof (v as ProjectVersion).id === 'string'
        && (v as ProjectVersion).edit !== undefined,
    )
  } catch {
    return []
  }
}

/** Save a version snapshot (no-op when the edit is unchanged from the latest). */
export function saveVersionSnapshot(
  projectId: string,
  edit: EditorEdit,
  label?: string,
): ProjectVersion | null {
  const all = listProjectVersions(projectId)
  const latest = all[all.length - 1]
  if (latest && JSON.stringify(latest.edit) === JSON.stringify(edit)) return null
  const record: ProjectVersion = {
    id: newId(),
    savedAt: new Date().toISOString(),
    label: label ?? `Version ${all.length + 1}`,
    edit: JSON.parse(JSON.stringify(edit)) as EditorEdit,
  }
  all.push(record)
  while (all.length > MAX_VERSIONS) all.shift()
  try {
    window.localStorage.setItem(versionsKey(projectId), JSON.stringify(all))
  } catch {
    // Storage full — the snapshot still exists in memory for this session.
  }
  return record
}

/** Restore a version by id (migrated); null when missing. */
export function restoreProjectVersion(projectId: string, versionId: string): EditorEdit | null {
  const found = listProjectVersions(projectId).find((v) => v.id === versionId)
  if (!found) return null
  return migrateEdit(JSON.parse(JSON.stringify(found.edit)) as EditorEdit)
}

export function deleteProjectVersion(projectId: string, versionId: string): void {
  try {
    const kept = listProjectVersions(projectId).filter((v) => v.id !== versionId)
    window.localStorage.setItem(versionsKey(projectId), JSON.stringify(kept))
  } catch {
    // Ignore storage errors.
  }
}

/** Autosave: draft + version snapshot + timestamp (item 29). */
export function autosaveProject(projectId: string, edit: EditorEdit): { savedAt: string } {
  const savedAt = new Date().toISOString()
  saveDraft(projectId, edit)
  saveVersionSnapshot(projectId, edit, `Autosave ${formatProjectTimestamp(savedAt)}`)
  try {
    window.localStorage.setItem(`${AUTOSAVE_KEY_PREFIX}${projectId}`, savedAt)
  } catch {
    // Ignore storage errors.
  }
  return { savedAt }
}

/** ISO timestamp of the last autosave, or null when never autosaved. */
export function lastAutosaveAt(projectId: string): string | null {
  try {
    return window.localStorage.getItem(`${AUTOSAVE_KEY_PREFIX}${projectId}`)
  } catch {
    return null
  }
}

/** Short human time for an ISO timestamp ("14:32:05"). */
export function formatProjectTimestamp(iso: string | null): string {
  if (!iso) return 'never'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return 'never'
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

// ---------------------------------------------------------------------------
// Project starters (item 30)
// ---------------------------------------------------------------------------

export interface ProjectStarter {
  id: string
  label: string
  blurb: string
}

export const PROJECT_STARTERS: ProjectStarter[] = [
  { id: 'intro', label: 'Intro', blurb: 'Bold title card up front, quick fade in' },
  { id: 'outro', label: 'Outro', blurb: 'Subscribe card at the end' },
  { id: 'vlog', label: 'Vlog', blurb: 'Clean minimal look, lower-third name card' },
  { id: 'promo', label: 'Promo', blurb: 'Sale badge + punchy zoom transitions' },
]

/** A fresh draft from a starter preset (texts/markers only — the video is the user's). */
export function createProjectFromStarter(starterId: string, sourceDuration: number): EditorEdit {
  const edit = blankEdit(sourceDuration)
  const dur = Math.max(0.5, sourceDuration)
  switch (starterId) {
    case 'intro':
      edit.texts = [
        {
          id: newId(), text: 'WATCH THIS', start: 0, duration: Math.min(2.5, dur),
          x: 0.5, y: 0.42, size: 0.09, color: '#ffffff', bold: true,
          animation: 'pop', style: 'outline', blend: 'normal', font: 'display',
          mask: 'none', keyframes: [], strokeWidth: 0.08, shadow: 0,
          letterSpacing: 0, align: 'center', lineHeight: 1.15, curve: 'none', bgShape: 'none',
        },
      ]
      edit.segments[0].effect = 'fade-in'
      break
    case 'outro':
      edit.texts = [
        {
          id: newId(), text: 'Subscribe for more', start: Math.max(0, dur - 3), duration: Math.min(3, dur),
          x: 0.5, y: 0.8, size: 0.06, color: '#ffffff', bold: true,
          animation: 'fade', style: 'bar', blend: 'normal', font: 'rounded',
          mask: 'none', keyframes: [], strokeWidth: 0.08, shadow: 0,
          letterSpacing: 0, align: 'center', lineHeight: 1.15, curve: 'none', bgShape: 'rounded',
        },
      ]
      edit.markers = [{ id: newId(), time: Math.max(0, dur - 3), label: 'Outro' }]
      break
    case 'vlog':
      edit.texts = [
        {
          id: newId(), text: 'Your Name Here', start: 0.5, duration: Math.min(3, dur),
          x: 0.5, y: 0.88, size: 0.055, color: '#ffffff', bold: true,
          animation: 'slide', style: 'bar', blend: 'normal', font: 'system',
          mask: 'none', keyframes: [], strokeWidth: 0.08, shadow: 0,
          letterSpacing: 0, align: 'center', lineHeight: 1.15, curve: 'none', bgShape: 'rounded',
        },
      ]
      edit.segments[0].filter = 'none'
      break
    case 'promo':
      edit.texts = [
        {
          id: newId(), text: '50% OFF TODAY', start: 0, duration: Math.min(2.5, dur),
          x: 0.5, y: 0.3, size: 0.075, color: '#111111', bold: true,
          animation: 'pop', style: 'highlight', blend: 'normal', font: 'display',
          mask: 'none', keyframes: [], strokeWidth: 0.08, shadow: 0,
          letterSpacing: 0, align: 'center', lineHeight: 1.15, curve: 'none', bgShape: 'badge',
        },
      ]
      edit.segments[0].effect = 'zoom-in'
      edit.segments[0].transition = { type: 'zoom', duration: 0.3 }
      break
    default:
      break
  }
  return edit
}

// ---------------------------------------------------------------------------
// Import from link (item 58)
// ---------------------------------------------------------------------------

/**
 * Fetch a direct MP4 URL into a File. Honest limits: only direct media
 * URLs work — a page URL, a YouTube link or a server without CORS
 * headers fails with a plain Error saying so. No YouTube handling here
 * (that is the worker's job).
 */
export async function importVideoFromLink(url: string): Promise<File> {
  const trimmed = (url ?? '').trim()
  if (!trimmed) throw new Error('Paste a direct video link first.')
  if (!/^https?:\/\//i.test(trimmed)) {
    throw new Error('That does not look like a direct link — it must start with http:// or https://.')
  }
  if (/youtube\.com|youtu\.be|tiktok\.com|instagram\.com/i.test(trimmed)) {
    throw new Error(
      'That is a video-page link, not a direct MP4 link — YouTube / TikTok / Instagram links cannot be imported here (use the Clipper worker for those).',
    )
  }
  let res: Response
  try {
    res = await fetch(trimmed)
  } catch {
    throw new Error(
      'Could not fetch that link — the server probably blocks cross-origin downloads (CORS). Only direct MP4 links from servers that allow it will work.',
    )
  }
  if (!res.ok) {
    throw new Error(`That link answered HTTP ${res.status} — it is not a downloadable video file.`)
  }
  const contentType = res.headers.get('content-type') ?? ''
  if (contentType && !/video\/|application\/octet-stream/i.test(contentType)) {
    throw new Error(`That link is a ${contentType} page, not a video file.`)
  }
  const blob = await res.blob()
  if (blob.size === 0) throw new Error('That link downloaded an empty file.')
  const nameFromUrl = trimmed.split('/').pop()?.split('?')[0] || 'imported-video.mp4'
  const name = /\.mp4|\.webm|\.mov$/i.test(nameFromUrl) ? nameFromUrl : 'imported-video.mp4'
  return new File([blob], name, { type: blob.type || 'video/mp4' })
}
