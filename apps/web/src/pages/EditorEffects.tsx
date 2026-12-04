/**
 * Round 5, item 22 — Effects store PAGE (/editor/effects).
 * Browse every transition, filter and effect the editor can apply.
 * The id/label lists are imported from lib/editor-model.ts
 * (TRANSITIONS, FILTERS, EFFECTS) — never duplicated by hand. The
 * one-line descriptions below are page copy only; the lists
 * themselves come from the model, so a new transition/filter/effect
 * added there shows up here automatically (with no description until
 * one is added to DESCRIPTION below).
 * "Try in editor" stores { kind, id } in localStorage under
 * `magician-clipper.pending-effect` and opens /editor, which reads
 * and clears it on mount (UI agent's side) and applies it to the
 * selected piece.
 */
import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Search, Sparkles, Wand2 } from 'lucide-react'
import { EmptyState } from '../components/EmptyState'
import { PageHeader } from '../components/PageHeader'
import {
  EFFECTS,
  FILTERS,
  TRANSITIONS,
  type EffectId,
  type FilterId,
  type TransitionType,
} from '../lib/editor-model'

const PENDING_EFFECT_KEY = 'magician-clipper.pending-effect'

type EffectKind = 'transition' | 'filter' | 'effect'

/** Page copy — one line per entry, split by kind because ids overlap
 * across kinds ('fade' is both a transition and a filter, 'glitch'
 * both a transition and an effect). Missing ids fall back to a generic line. */
const TRANSITION_DESCRIPTIONS: Partial<Record<TransitionType, string>> = {
  fade: 'One clip fades out as the next fades in.',
  dissolve: 'A soft cross-dissolve between clips.',
  slide: 'The next clip slides in over the last.',
  zoom: 'A zooming push into the next clip.',
  wipe: 'A clean wipe reveals the next clip.',
  'zoom-out': 'Pulls back out of the clip into the next.',
  spin: 'The frame spins into the next clip.',
  glitch: 'A digital glitch cut between clips.',
  push: 'The next clip pushes the last one off-screen.',
  iris: 'An iris opens onto the next clip.',
  flash: 'A bright flash bridges the cut.',
  'cross-zoom': 'Both clips zoom through each other at the cut.',
}

const FILTER_DESCRIPTIONS: Partial<Record<FilterId, string>> = {
  bw: 'Classic black and white.',
  sepia: 'Warm, aged brown tones.',
  vintage: 'Faded, old-photo warmth.',
  vivid: 'Punchy saturation and contrast.',
  cool: 'A cold, blue-tinted look.',
  warm: 'A warm, golden tint.',
  fade: 'Soft, lifted, low-contrast look.',
  noir: 'High-contrast black and white.',
  blur: 'A soft whole-frame blur.',
  dramatic: 'Deep contrast for a moody frame.',
  golden: 'Golden-hour glow.',
  'teal-orange': 'Cinematic teal shadows, orange highlights.',
  'cross-process': 'Cross-processed film colours.',
  lomo: 'Lomo-style saturated vignette feel.',
  polaroid: 'Bright, soft instant-photo look.',
  night: 'Dark, cool night-time tones.',
  sunset: 'Warm sunset oranges and pinks.',
  'mono-red': 'Single-colour red monochrome.',
  'cold-blue': 'Icy blue, crisp and clean.',
}

const EFFECT_DESCRIPTIONS: Partial<Record<EffectId, string>> = {
  'fade-in': 'The clip fades in from black.',
  'fade-out': 'The clip fades out to black.',
  'fade-in-out': 'Fades in at the start and out at the end.',
  'zoom-in': 'A slow zoom-in across the clip.',
  shake: 'A handheld camera shake.',
  glitch: 'Digital glitch distortion.',
  'blur-soft': 'A gentle blur over the clip.',
  pixelate: 'Retro pixelated blocks.',
  vhs: 'VHS tape look — scanlines and wobble.',
  'light-leak': 'Warm light leaking across the frame.',
  'old-film': 'Scratches and flicker like old film.',
}

const KIND_LABEL: Record<EffectKind, string> = {
  transition: 'Transitions tab',
  filter: 'Filters tab',
  effect: 'Effects tab',
}

type StoreEntry = {
  kind: EffectKind
  id: string
  label: string
  description: string
}

const ALL_ENTRIES: StoreEntry[] = [
  ...TRANSITIONS.filter((t) => t.id !== 'none').map((t) => ({
    kind: 'transition' as const,
    id: t.id,
    label: t.label,
    description: TRANSITION_DESCRIPTIONS[t.id] ?? 'A transition between two clips.',
  })),
  ...FILTERS.filter((f) => f.id !== 'none').map((f) => ({
    kind: 'filter' as const,
    id: f.id,
    label: f.label,
    description: FILTER_DESCRIPTIONS[f.id] ?? 'A colour look for the clip.',
  })),
  ...EFFECTS.filter((e) => e.id !== 'none').map((e) => ({
    kind: 'effect' as const,
    id: e.id,
    label: e.label,
    description: EFFECT_DESCRIPTIONS[e.id] ?? 'A motion effect on the clip.',
  })),
]

const TABS: { id: 'all' | EffectKind; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'transition', label: 'Transitions' },
  { id: 'filter', label: 'Filters' },
  { id: 'effect', label: 'Effects' },
]

export function EditorEffectsPage() {
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const [tab, setTab] = useState<'all' | EffectKind>('all')
  const [message, setMessage] = useState<string | null>(null)

  const entries = useMemo(() => {
    const q = query.trim().toLowerCase()
    return ALL_ENTRIES.filter((e) => {
      if (tab !== 'all' && e.kind !== tab) return false
      if (!q) return true
      return (
        e.label.toLowerCase().includes(q) ||
        e.description.toLowerCase().includes(q) ||
        e.id.toLowerCase().includes(q)
      )
    })
  }, [query, tab])

  const tryInEditor = (entry: StoreEntry) => {
    try {
      window.localStorage.setItem(
        PENDING_EFFECT_KEY,
        JSON.stringify({ kind: entry.kind, id: entry.id }),
      )
    } catch {
      setMessage('Could not save the pending effect — browser storage is unavailable.')
      return
    }
    navigate('/editor')
  }

  return (
    <div>
      <PageHeader
        title="Effects Store"
        subtitle="Every transition, filter and effect in the Studio Editor — pick one and try it on the selected piece."
        icon={<Sparkles className="h-5 w-5" />}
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
            placeholder="Search transitions, filters, effects…"
            aria-label="Search effects"
            className="w-full rounded-lg border border-ink-border bg-ink-panel py-2 pl-9 pr-3 text-sm text-white"
          />
        </div>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by kind">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              aria-pressed={tab === t.id}
              className={`rounded-full border px-3 py-1.5 text-xs font-semibold ${
                tab === t.id
                  ? 'border-transparent bg-gradient-to-r from-[#7c3aed] via-[#d946ef] to-[#22d3ee] text-white'
                  : 'border-ink-border text-white hover:bg-white/5'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {entries.length === 0 ? (
        <EmptyState
          title="Nothing matches"
          description="Try a different search, or clear the tab filter."
          icon={<Wand2 className="h-7 w-7" />}
        />
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {entries.map((entry) => (
            <li key={`${entry.kind}-${entry.id}`} className="panel-royal flex flex-col p-4">
              <div className="flex items-start justify-between gap-2">
                <h2 className="text-base font-semibold text-white">{entry.label}</h2>
                <span className="shrink-0 rounded-full border border-ink-border px-2 py-0.5 text-[11px] font-semibold capitalize text-[var(--color-text-muted)]">
                  {entry.kind}
                </span>
              </div>
              <p className="mt-1 flex-1 text-sm text-[var(--color-text-muted)]">
                {entry.description}
              </p>
              <p className="mt-3 text-xs text-white/70">
                Lives in the editor's {KIND_LABEL[entry.kind]}
              </p>
              <div className="mt-3">
                <button
                  type="button"
                  onClick={() => tryInEditor(entry)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#7c3aed] via-[#d946ef] to-[#22d3ee] px-3 py-1.5 text-sm font-semibold text-white"
                >
                  <Wand2 className="h-4 w-4" aria-hidden />
                  Try in editor
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
