/**
 * Round 5, item 21 — Templates gallery PAGE (/editor/templates).
 * Browse the built-in templates (EDIT_TEMPLATES in lib/editor-model.ts)
 * plus the user's saved custom templates (loadUserTemplates() — same
 * store the editor uses to save them), filter by category, search, and
 * Apply: stores the chosen template id in localStorage under
 * `magician-clipper.pending-template` and opens /editor, which reads
 * and clears it on mount (UI agent's side). Built-in ids are looked up
 * by applyTemplate(); custom ids are looked up by the editor via
 * loadUserTemplates() — both are plain id strings, so one key covers
 * both kinds.
 */
import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { LayoutTemplate, Play, Search, Trash2 } from 'lucide-react'
import { EmptyState } from '../components/EmptyState'
import { PageHeader } from '../components/PageHeader'
import {
  EDIT_TEMPLATES,
  EFFECTS,
  FILTERS,
  TEMPLATE_CATEGORIES,
  TEXT_STYLES,
  TRANSITIONS,
  deleteUserTemplate,
  loadUserTemplates,
  type EditTemplate,
  type UserTemplate,
} from '../lib/editor-model'

const PENDING_TEMPLATE_KEY = 'magician-clipper.pending-template'

function labelOf(list: { id: string; label: string }[], id: string): string {
  return list.find((item) => item.id === id)?.label ?? id
}

type GalleryTemplate = {
  id: string
  name: string
  category: string
  blurb: string
  /** Human-readable "what it applies" lines; custom templates show edit counts instead. */
  applies: string[]
  custom: boolean
  createdAt?: string
}

function builtInToGallery(t: EditTemplate): GalleryTemplate {
  return {
    id: t.id,
    name: t.label,
    category: t.category,
    blurb: t.blurb,
    applies: [
      `Filter: ${labelOf(FILTERS, t.filter)}`,
      `Transition: ${labelOf(TRANSITIONS, t.transition)}`,
      `Text: ${labelOf(TEXT_STYLES, t.textStyle)}`,
      `Effect: ${labelOf(EFFECTS, t.effect)}`,
    ],
    custom: false,
  }
}

function customToGallery(t: UserTemplate): GalleryTemplate {
  return {
    id: t.id,
    name: t.name,
    category: t.category,
    blurb: 'Your saved edit — filter, transitions, text style and effects as you saved them.',
    applies: [
      `${t.edit.segments.length} video piece${t.edit.segments.length === 1 ? '' : 's'}`,
      `${t.edit.texts.length} text overlay${t.edit.texts.length === 1 ? '' : 's'}`,
      `${t.edit.music.length} music track${t.edit.music.length === 1 ? '' : 's'}`,
    ],
    custom: true,
    createdAt: t.createdAt,
  }
}

export function EditorTemplatesPage() {
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('All')
  const [customTemplates, setCustomTemplates] = useState<UserTemplate[]>(() =>
    loadUserTemplates(),
  )
  const [message, setMessage] = useState<string | null>(null)

  const templates = useMemo<GalleryTemplate[]>(() => {
    const q = query.trim().toLowerCase()
    const all: GalleryTemplate[] = [
      ...EDIT_TEMPLATES.map(builtInToGallery),
      ...customTemplates.map(customToGallery),
    ]
    return all.filter((t) => {
      if (category !== 'All' && t.category !== category) return false
      if (!q) return true
      return (
        t.name.toLowerCase().includes(q) ||
        t.blurb.toLowerCase().includes(q) ||
        t.category.toLowerCase().includes(q)
      )
    })
  }, [query, category, customTemplates])

  const applyTemplate = (t: GalleryTemplate) => {
    try {
      window.localStorage.setItem(PENDING_TEMPLATE_KEY, t.id)
    } catch {
      // Storage unavailable — the editor cannot pick it up; say so.
      setMessage('Could not save the pending template — browser storage is unavailable.')
      return
    }
    navigate('/editor')
  }

  const handleDeleteCustom = (t: GalleryTemplate) => {
    if (!window.confirm(`Delete your template “${t.name}”? This cannot be undone.`)) return
    deleteUserTemplate(t.id)
    setCustomTemplates(loadUserTemplates())
    setMessage(`Template “${t.name}” deleted.`)
  }

  return (
    <div>
      <PageHeader
        title="Editor Templates"
        subtitle="One-tap looks for the Studio Editor — a filter, a transition, a text style and an effect, applied to your whole edit. Save your own from the editor's Templates tab."
        icon={<LayoutTemplate className="h-5 w-5" />}
      />

      {message ? (
        <p className="mb-4 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-200">
          {message}
        </p>
      ) : null}

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative min-w-56 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--color-text-muted)]" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search templates…"
            aria-label="Search templates"
            className="w-full rounded-lg border border-ink-border bg-ink-panel py-2 pl-9 pr-3 text-sm text-white"
          />
        </div>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by category">
          {['All', ...TEMPLATE_CATEGORIES].map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setCategory(c)}
              aria-pressed={category === c}
              className={`rounded-full border px-3 py-1.5 text-xs font-semibold ${
                category === c
                  ? 'border-transparent bg-gradient-to-r from-[#7c3aed] via-[#d946ef] to-[#22d3ee] text-white'
                  : 'border-ink-border text-white hover:bg-white/5'
              }`}
            >
              {c}
            </button>
          ))}
        </div>
      </div>

      {templates.length === 0 ? (
        <EmptyState
          title="No templates match"
          description="Try a different search, or clear the category filter. Your own saved templates appear here once you save one from the editor."
          icon={<LayoutTemplate className="h-7 w-7" />}
        />
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {templates.map((t) => (
            <li key={`${t.custom ? 'custom' : 'builtin'}-${t.id}`} className="panel-royal flex flex-col p-4">
              <div className="flex items-start justify-between gap-2">
                <h2 className="text-base font-semibold text-white">{t.name}</h2>
                <span className="shrink-0 rounded-full border border-ink-border px-2 py-0.5 text-[11px] font-semibold text-[var(--color-text-muted)]">
                  {t.category}
                </span>
              </div>
              <p className="mt-1 text-sm text-[var(--color-text-muted)]">{t.blurb}</p>
              <ul className="mt-3 space-y-1 text-xs text-white/80">
                {t.applies.map((a) => (
                  <li key={a}>{a}</li>
                ))}
              </ul>
              {t.custom && t.createdAt ? (
                <p className="mt-2 text-[11px] text-[var(--color-text-muted)]">
                  Saved {new Date(t.createdAt).toLocaleDateString()}
                </p>
              ) : null}
              <div className="mt-4 flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => applyTemplate(t)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#7c3aed] via-[#d946ef] to-[#22d3ee] px-3 py-1.5 text-sm font-semibold text-white"
                >
                  <Play className="h-4 w-4" aria-hidden />
                  Apply in editor
                </button>
                {t.custom ? (
                  <button
                    type="button"
                    onClick={() => handleDeleteCustom(t)}
                    aria-label={`Delete template ${t.name}`}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-red-500/40 px-3 py-1.5 text-sm text-red-200 hover:bg-red-500/10"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden />
                    Delete
                  </button>
                ) : null}
                {t.custom ? (
                  <span className="ml-auto rounded-full bg-white/10 px-2 py-0.5 text-[11px] font-semibold text-white">
                    Yours
                  </span>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
