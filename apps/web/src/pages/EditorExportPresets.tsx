/**
 * Round 5, item 24 — Export presets PAGE (/editor/export-presets).
 * Named presets for the Studio Editor export. The browser export
 * ceiling is 1080p/30fps, MP4 container (WebM where the browser
 * cannot record MP4, never MOV) — so this page NEVER offers 4K,
 * 60 fps or MOV. fps/resolution/quality options come from the
 * model (ExportFps, EXPORT_RESOLUTIONS, EXPORT_BITRATES) — the
 * bitrate shown for a quality tier is the model's real one.
 * Custom presets are saved in localStorage
 * `magician-clipper.export-presets`. Apply stores the chosen preset
 * in localStorage under `magician-clipper.pending-export-preset`
 * and opens /editor, whose export dialog reads it (UI agent's side).
 */
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Download, Play, Plus, Trash2 } from 'lucide-react'
import { EmptyState } from '../components/EmptyState'
import { PageHeader } from '../components/PageHeader'
import {
  EXPORT_BITRATES,
  EXPORT_RESOLUTIONS,
  type ExportFps,
  type ExportQuality,
} from '../lib/editor-model'

const CUSTOM_PRESETS_KEY = 'magician-clipper.export-presets'
const PENDING_EXPORT_PRESET_KEY = 'magician-clipper.pending-export-preset'

export interface ExportPreset {
  id: string
  name: string
  blurb: string
  fps: ExportFps
  /** Long edge in px — 360 / 480 / 720 / 1080 only, never 4K. */
  resolution: number
  quality: ExportQuality
  withAudio: boolean
  custom: boolean
}

const QUALITY_LABELS: Record<ExportQuality, string> = {
  lower: 'Lower',
  recommended: 'Recommended',
  higher: 'Higher',
}

const BUILT_IN_PRESETS: ExportPreset[] = [
  {
    id: 'tiktok-1080p30',
    name: 'TikTok 1080p/30',
    blurb: 'Vertical 9:16 export for TikTok.',
    fps: 30,
    resolution: 1080,
    quality: 'recommended',
    withAudio: true,
    custom: false,
  },
  {
    id: 'reels-1080p30',
    name: 'Reels 1080p/30',
    blurb: 'Vertical 9:16 export for Instagram Reels.',
    fps: 30,
    resolution: 1080,
    quality: 'recommended',
    withAudio: true,
    custom: false,
  },
  {
    id: 'shorts-1080p30',
    name: 'YouTube Shorts 1080p/30',
    blurb: 'Vertical 9:16 export for YouTube Shorts.',
    fps: 30,
    resolution: 1080,
    quality: 'recommended',
    withAudio: true,
    custom: false,
  },
  {
    id: 'draft-480p24',
    name: 'Draft 480p/24',
    blurb: 'Small, fast preview export for checking a cut.',
    fps: 24,
    resolution: 480,
    quality: 'lower',
    withAudio: true,
    custom: false,
  },
]

function loadCustomPresets(): ExportPreset[] {
  try {
    const raw = window.localStorage.getItem(CUSTOM_PRESETS_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (p): p is ExportPreset =>
        !!p &&
        typeof p === 'object' &&
        typeof (p as ExportPreset).id === 'string' &&
        typeof (p as ExportPreset).name === 'string' &&
        ((p as ExportPreset).fps === 24 || (p as ExportPreset).fps === 30) &&
        EXPORT_RESOLUTIONS.some((r) => r.id === (p as ExportPreset).resolution) &&
        ((p as ExportPreset).quality === 'lower' ||
          (p as ExportPreset).quality === 'recommended' ||
          (p as ExportPreset).quality === 'higher'),
    )
  } catch {
    return []
  }
}

function resolutionLabel(id: number): string {
  return EXPORT_RESOLUTIONS.find((r) => r.id === id)?.label ?? `${id}p`
}

export function EditorExportPresetsPage() {
  const navigate = useNavigate()
  const [customPresets, setCustomPresets] = useState<ExportPreset[]>(() => loadCustomPresets())
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  // New-custom-preset form (fps/resolution/quality only ever offer
  // the browser-supported values — 24/30 fps, up to 1080p).
  const [newName, setNewName] = useState('')
  const [newFps, setNewFps] = useState<ExportFps>(30)
  const [newResolution, setNewResolution] = useState<number>(1080)
  const [newQuality, setNewQuality] = useState<ExportQuality>('recommended')
  const [newWithAudio, setNewWithAudio] = useState(true)

  const persistCustom = (next: ExportPreset[]) => {
    setCustomPresets(next)
    try {
      window.localStorage.setItem(CUSTOM_PRESETS_KEY, JSON.stringify(next))
    } catch {
      setError('Could not save custom presets — browser storage is unavailable.')
    }
  }

  const saveCustomPreset = () => {
    const name = newName.trim()
    if (!name) {
      setError('Give the preset a name first.')
      return
    }
    setError(null)
    const preset: ExportPreset = {
      id: `custom-${Date.now().toString(36)}`,
      name,
      blurb: 'Your saved preset.',
      fps: newFps,
      resolution: newResolution,
      quality: newQuality,
      withAudio: newWithAudio,
      custom: true,
    }
    persistCustom([...customPresets, preset])
    setNewName('')
    setMessage(`Preset “${name}” saved.`)
  }

  const deleteCustomPreset = (preset: ExportPreset) => {
    if (!window.confirm(`Delete the preset “${preset.name}”? This cannot be undone.`)) return
    persistCustom(customPresets.filter((p) => p.id !== preset.id))
    setMessage(`Preset “${preset.name}” deleted.`)
  }

  const applyPreset = (preset: ExportPreset) => {
    try {
      window.localStorage.setItem(
        PENDING_EXPORT_PRESET_KEY,
        JSON.stringify({
          id: preset.id,
          name: preset.name,
          fps: preset.fps,
          resolution: preset.resolution,
          quality: preset.quality,
          withAudio: preset.withAudio,
        }),
      )
    } catch {
      setError('Could not save the pending preset — browser storage is unavailable.')
      return
    }
    navigate('/editor')
  }

  const renderPreset = (preset: ExportPreset) => (
    <li key={preset.id} className="panel-royal flex flex-col p-4">
      <div className="flex items-start justify-between gap-2">
        <h2 className="text-base font-semibold text-white">{preset.name}</h2>
        {preset.custom ? (
          <span className="shrink-0 rounded-full bg-white/10 px-2 py-0.5 text-[11px] font-semibold text-white">
            Yours
          </span>
        ) : null}
      </div>
      <p className="mt-1 text-sm text-[var(--color-text-muted)]">{preset.blurb}</p>
      <ul className="mt-3 space-y-1 text-xs text-white/80">
        <li>
          Resolution: {resolutionLabel(preset.resolution)} · {preset.fps} fps
        </li>
        <li>
          Quality: {QUALITY_LABELS[preset.quality]} ({(EXPORT_BITRATES[preset.quality] / 1_000_000).toFixed(0)} Mbps)
        </li>
        <li>Audio: {preset.withAudio ? 'Included' : 'No audio (video only)'}</li>
        <li>Format: MP4 where the browser supports it, otherwise WebM — never MOV.</li>
      </ul>
      <div className="mt-4 flex items-center gap-2">
        <button
          type="button"
          onClick={() => applyPreset(preset)}
          className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#7c3aed] via-[#d946ef] to-[#22d3ee] px-3 py-1.5 text-sm font-semibold text-white"
        >
          <Play className="h-4 w-4" aria-hidden />
          Apply in editor
        </button>
        {preset.custom ? (
          <button
            type="button"
            onClick={() => deleteCustomPreset(preset)}
            aria-label={`Delete preset ${preset.name}`}
            className="inline-flex items-center gap-1.5 rounded-xl border border-red-500/40 px-3 py-1.5 text-sm text-red-200 hover:bg-red-500/10"
          >
            <Trash2 className="h-4 w-4" aria-hidden />
            Delete
          </button>
        ) : null}
      </div>
    </li>
  )

  return (
    <div>
      <PageHeader
        title="Export Presets"
        subtitle="One-tap export settings for the Studio Editor. The browser export tops out at 1080p/30fps, MP4 — there is no 4K, 60 fps or MOV here, because no browser can encode them."
        icon={<Download className="h-5 w-5" />}
      />

      {message ? (
        <p className="mb-4 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-200">
          {message}
        </p>
      ) : null}
      {error ? (
        <p className="mb-4 rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-200">
          {error}
        </p>
      ) : null}

      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {BUILT_IN_PRESETS.map(renderPreset)}
      </ul>

      {customPresets.length > 0 ? (
        <>
          <h2 className="mb-2 mt-8 text-sm font-semibold text-white">Your presets</h2>
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {customPresets.map(renderPreset)}
          </ul>
        </>
      ) : null}

      <section className="panel-royal mt-8 p-4" aria-label="Save a custom preset">
        <h2 className="flex items-center gap-2 text-base font-semibold text-white">
          <Plus className="h-4 w-4" />
          Save a custom preset
        </h2>
        <p className="mt-1 text-xs text-[var(--color-text-muted)]">
          Only values the browser export supports are offered: 24 or 30 fps, up to
          1080p, MP4/WebM.
        </p>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <label className="block">
            <span className="text-sm font-medium text-white">Name</span>
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="e.g. Client preview"
              className="mt-1 w-full rounded-lg border border-ink-border bg-ink-panel px-3 py-2 text-sm text-white"
            />
          </label>
          <label className="block">
            <span className="text-sm font-medium text-white">Frame rate</span>
            <select
              value={newFps}
              onChange={(e) => setNewFps(Number(e.target.value) as ExportFps)}
              className="mt-1 w-full rounded-lg border border-ink-border bg-ink-panel px-3 py-2 text-sm text-white"
            >
              <option value={24}>24 fps</option>
              <option value={30}>30 fps</option>
            </select>
          </label>
          <label className="block">
            <span className="text-sm font-medium text-white">Resolution</span>
            <select
              value={newResolution}
              onChange={(e) => setNewResolution(Number(e.target.value))}
              className="mt-1 w-full rounded-lg border border-ink-border bg-ink-panel px-3 py-2 text-sm text-white"
            >
              {EXPORT_RESOLUTIONS.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.label}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="text-sm font-medium text-white">Quality</span>
            <select
              value={newQuality}
              onChange={(e) => setNewQuality(e.target.value as ExportQuality)}
              className="mt-1 w-full rounded-lg border border-ink-border bg-ink-panel px-3 py-2 text-sm text-white"
            >
              {(Object.keys(QUALITY_LABELS) as ExportQuality[]).map((q) => (
                <option key={q} value={q}>
                  {QUALITY_LABELS[q]} ({(EXPORT_BITRATES[q] / 1_000_000).toFixed(0)} Mbps)
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-end gap-2 pb-2">
            <input
              type="checkbox"
              checked={newWithAudio}
              onChange={(e) => setNewWithAudio(e.target.checked)}
              className="h-4 w-4 accent-[#d946ef]"
            />
            <span className="text-sm font-medium text-white">Include audio</span>
          </label>
        </div>
        <div className="mt-4">
          <button
            type="button"
            onClick={saveCustomPreset}
            disabled={!newName.trim()}
            className="rounded-xl bg-gradient-to-r from-[#7c3aed] via-[#d946ef] to-[#22d3ee] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
          >
            Save preset
          </button>
        </div>
      </section>

      {customPresets.length === 0 ? (
        <div className="mt-6">
          <EmptyState
            title="No custom presets yet"
            description="Save one above and it will appear here, ready to apply or delete."
            icon={<Download className="h-7 w-7" />}
          />
        </div>
      ) : null}
    </div>
  )
}
