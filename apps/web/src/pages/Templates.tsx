/**
 * Templates (Batch 21, 2026-11-29): the saved job presets library.
 * Every template is a named snapshot of the New Job settings (no
 * source — the video/link is always chosen fresh). Apply opens the
 * wizard with that template's settings loaded exactly (?preset=);
 * Edit renames it and/or changes the key fields (platform, aspect,
 * clip count, duration, caption style, layout — the rest of the
 * stored settings are kept as-is); Delete removes it for real.
 * A template never stores manual windows / series (they name
 * moments in one specific source), so the edit form has no such
 * fields. Empty state is honest: no templates yet, save one from
 * the wizard.
 */
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Bookmark, Pencil, Play, Trash2 } from 'lucide-react'
import { EmptyState } from '../components/EmptyState'
import { PageHeader } from '../components/PageHeader'
import { CAPTION_LANGUAGES, LAYOUT_LABELS } from '../lib/jobs'
import { CAPTION_STYLES, getCaptionStyle } from '../lib/captionStyles'
import {
  deletePreset,
  listPresets,
  updatePreset,
  type JobPreset,
  type PresetSettings,
} from '../lib/presets'

function settingsSummary(s: PresetSettings): string {
  const language =
    CAPTION_LANGUAGES.find((l) => l.id === s.captions_language)?.label ?? s.captions_language
  const style = getCaptionStyle(s.caption_style).name
  const layout = LAYOUT_LABELS[s.layout] ?? s.layout
  return [
    s.platform === 'instagram' ? 'Instagram' : 'TikTok',
    s.aspect_ratio,
    `${s.clip_count} clip${s.clip_count === 1 ? '' : 's'}`,
    `${s.duration_seconds}s`,
    style,
    language,
    layout,
  ].join(' • ')
}

export function TemplatesPage() {
  const [presets, setPresets] = useState<JobPreset[]>([])
  const [loading, setLoading] = useState(true)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [deletingId, setDeletingId] = useState<number | null>(null)
  const [editing, setEditing] = useState<JobPreset | null>(null)
  const [editName, setEditName] = useState('')
  const [editPlatform, setEditPlatform] = useState<'tiktok' | 'instagram'>('tiktok')
  const [editAspect, setEditAspect] = useState<'9:16' | '16:9' | '1:1' | '4:5'>('9:16')
  const [editClipCount, setEditClipCount] = useState(3)
  const [editDuration, setEditDuration] = useState(30)
  const [editCaptionStyle, setEditCaptionStyle] = useState('punchy')
  const [editLayout, setEditLayout] = useState<PresetSettings['layout']>('center_crop')
  const [editSaving, setEditSaving] = useState(false)

  const load = async () => {
    setLoading(true)
    setError(null)
    try {
      setPresets(await listPresets())
    } catch {
      setError('Templates could not be loaded — the backend is not reachable.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const openEdit = (preset: JobPreset) => {
    setEditing(preset)
    setEditName(preset.name)
    setEditPlatform(preset.settings.platform)
    setEditAspect(preset.settings.aspect_ratio)
    setEditClipCount(preset.settings.clip_count)
    setEditDuration(preset.settings.duration_seconds)
    setEditCaptionStyle(preset.settings.caption_style)
    setEditLayout(preset.settings.layout)
    setMessage(null)
    setError(null)
  }

  const saveEdit = async () => {
    if (!editing) return
    const name = editName.trim()
    if (!name) {
      setError('Give the template a name first.')
      return
    }
    if (editClipCount < 1 || editClipCount > 20) {
      setError('Clip count must be 1–20.')
      return
    }
    if (editDuration < 5 || editDuration > 300) {
      setError('Clip duration must be 5–300 seconds.')
      return
    }
    setEditSaving(true)
    setError(null)
    const result = await updatePreset(editing.id, {
      name,
      settings: {
        ...editing.settings,
        platform: editPlatform,
        aspect_ratio: editAspect,
        clip_count: editClipCount,
        duration_seconds: editDuration,
        caption_style: editCaptionStyle,
        layout: editLayout,
      },
    })
    setEditSaving(false)
    if (!result.ok) {
      setError(result.error)
      return
    }
    setPresets((current) =>
      current.map((p) => (p.id === editing.id ? result.preset : p)),
    )
    setEditing(null)
    setMessage(`Template “${result.preset.name}” saved.`)
  }

  const handleDelete = async (preset: JobPreset) => {
    if (!window.confirm(`Delete the template “${preset.name}”? This cannot be undone.`)) {
      return
    }
    setDeletingId(preset.id)
    setError(null)
    const result = await deletePreset(preset.id)
    setDeletingId(null)
    if (!result.ok) {
      setError(result.error)
      return
    }
    setPresets((current) => current.filter((p) => p.id !== preset.id))
    setMessage(`Template “${preset.name}” deleted.`)
  }

  return (
    <div>
      <PageHeader
        title="Templates"
        subtitle="Saved job settings — apply one to a new job with one click, or edit it here."
        icon={<Bookmark className="h-5 w-5" />}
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

      {loading ? (
        <p className="text-sm text-[var(--color-text-muted)]">Loading templates…</p>
      ) : presets.length === 0 ? (
        <EmptyState
          title="No templates yet"
          description="Save one from the AI Clipper — set up a job the way you like it, then “Save as template”. It will show up here, ready to apply to any new video."
          icon={<Bookmark className="h-7 w-7" />}
          action={
            <Link
              to="/clipper"
              className="rounded-xl bg-gradient-to-r from-[#7c3aed] via-[#d946ef] to-[#22d3ee] px-4 py-2 text-sm font-semibold text-white"
            >
              Open the AI Clipper
            </Link>
          }
        />
      ) : (
        <ul className="space-y-3">
          {presets.map((preset) => (
            <li
              key={preset.id}
              className="rounded-2xl border border-ink-border bg-ink-panel p-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="truncate text-base font-semibold text-white">
                    {preset.name}
                  </h2>
                  <p className="mt-1 text-xs text-[var(--color-text-muted)]">
                    {settingsSummary(preset.settings)}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Link
                    to={`/clipper?preset=${preset.id}`}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#7c3aed] via-[#d946ef] to-[#22d3ee] px-3 py-1.5 text-sm font-semibold text-white"
                  >
                    <Play className="h-4 w-4" aria-hidden />
                    Apply
                  </Link>
                  <button
                    type="button"
                    onClick={() => openEdit(preset)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-ink-border px-3 py-1.5 text-sm text-white hover:bg-white/5"
                  >
                    <Pencil className="h-4 w-4" aria-hidden />
                    Edit
                  </button>
                  <button
                    type="button"
                    disabled={deletingId === preset.id}
                    onClick={() => void handleDelete(preset)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-red-500/40 px-3 py-1.5 text-sm text-red-200 hover:bg-red-500/10 disabled:opacity-50"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden />
                    Delete
                  </button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      {editing ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          role="dialog"
          aria-modal="true"
          aria-label={`Edit template ${editing.name}`}
        >
          <div className="w-full max-w-lg rounded-2xl border border-ink-border bg-ink-panel p-5">
            <h2 className="text-lg font-semibold text-white">Edit template</h2>
            <p className="mt-1 text-xs text-[var(--color-text-muted)]">
              Rename it and change the key settings. Everything else
              stored in the template stays exactly as it was.
            </p>
            <div className="mt-4 space-y-3">
              <label className="block">
                <span className="text-sm font-medium text-white">Name</span>
                <input
                  type="text"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-ink-border bg-ink-panel px-3 py-2 text-sm text-white"
                />
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="block">
                  <span className="text-sm font-medium text-white">Platform</span>
                  <select
                    value={editPlatform}
                    onChange={(e) =>
                      setEditPlatform(e.target.value as 'tiktok' | 'instagram')
                    }
                    className="mt-1 w-full rounded-lg border border-ink-border bg-ink-panel px-3 py-2 text-sm text-white"
                  >
                    <option value="tiktok">TikTok</option>
                    <option value="instagram">Instagram</option>
                  </select>
                </label>
                <label className="block">
                  <span className="text-sm font-medium text-white">Aspect ratio</span>
                  <select
                    value={editAspect}
                    onChange={(e) =>
                      setEditAspect(
                        e.target.value as '9:16' | '16:9' | '1:1' | '4:5',
                      )
                    }
                    className="mt-1 w-full rounded-lg border border-ink-border bg-ink-panel px-3 py-2 text-sm text-white"
                  >
                    <option value="9:16">9:16 (vertical)</option>
                    <option value="16:9">16:9 (wide)</option>
                    <option value="1:1">1:1 (square)</option>
                    <option value="4:5">4:5 (portrait)</option>
                  </select>
                </label>
                <label className="block">
                  <span className="text-sm font-medium text-white">Clip count (1–20)</span>
                  <input
                    type="number"
                    min={1}
                    max={20}
                    value={editClipCount}
                    onChange={(e) => setEditClipCount(Number(e.target.value))}
                    className="mt-1 w-full rounded-lg border border-ink-border bg-ink-panel px-3 py-2 text-sm text-white"
                  />
                </label>
                <label className="block">
                  <span className="text-sm font-medium text-white">Clip duration, seconds (5–300)</span>
                  <input
                    type="number"
                    min={5}
                    max={300}
                    value={editDuration}
                    onChange={(e) => setEditDuration(Number(e.target.value))}
                    className="mt-1 w-full rounded-lg border border-ink-border bg-ink-panel px-3 py-2 text-sm text-white"
                  />
                </label>
                <label className="block">
                  <span className="text-sm font-medium text-white">Caption style</span>
                  <select
                    value={editCaptionStyle}
                    onChange={(e) => setEditCaptionStyle(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-ink-border bg-ink-panel px-3 py-2 text-sm text-white"
                  >
                    {CAPTION_STYLES.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  <span className="text-sm font-medium text-white">Layout</span>
                  <select
                    value={editLayout}
                    onChange={(e) =>
                      setEditLayout(e.target.value as PresetSettings['layout'])
                    }
                    className="mt-1 w-full rounded-lg border border-ink-border bg-ink-panel px-3 py-2 text-sm text-white"
                  >
                    {(Object.keys(LAYOUT_LABELS) as PresetSettings['layout'][]).map(
                      (layout) => (
                        <option key={layout} value={layout}>
                          {LAYOUT_LABELS[layout]}
                        </option>
                      ),
                    )}
                  </select>
                </label>
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="rounded-xl border border-ink-border px-4 py-2 text-sm text-white hover:bg-white/5"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={editSaving}
                onClick={() => void saveEdit()}
                className="rounded-xl bg-gradient-to-r from-[#7c3aed] via-[#d946ef] to-[#22d3ee] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
              >
                {editSaving ? 'Saving…' : 'Save changes'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
