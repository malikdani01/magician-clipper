/**
 * Round 5, item 25 — Keyboard shortcuts help PAGE (/editor/shortcuts).
 * Every shortcut listed under "Implemented" was verified in
 * pages/Editor.tsx — the global keydown handler (lines ~1083-1145)
 * plus nudgeSelection (lines ~2409-2412, one frame = 1/30 s).
 * Nothing is listed as implemented unless the code does it.
 * The "New in round 5" section (§17 items 42-44: frame step,
 * zoom presets, playback speed) is implemented in this round as
 * on-screen buttons in the editor transport / timeline — no key
 * bindings are invented for them here.
 */
import { useMemo, useState } from 'react'
import { Keyboard, Search } from 'lucide-react'
import { EmptyState } from '../components/EmptyState'
import { PageHeader } from '../components/PageHeader'

type Shortcut = {
  keys: string
  action: string
  detail: string
  section: 'Editing' | 'Playback' | 'Timeline'
}

const IMPLEMENTED: Shortcut[] = [
  {
    keys: 'Ctrl / ⌘ + Z',
    action: 'Undo',
    detail: 'Undo the last edit.',
    section: 'Editing',
  },
  {
    keys: 'Ctrl / ⌘ + Shift + Z',
    action: 'Redo',
    detail: 'Redo an undone edit.',
    section: 'Editing',
  },
  {
    keys: 'Ctrl / ⌘ + Y',
    action: 'Redo',
    detail: 'Redo an undone edit (same as Ctrl/⌘ + Shift + Z).',
    section: 'Editing',
  },
  {
    keys: 'Ctrl / ⌘ + C',
    action: 'Copy',
    detail: 'Copy the selected video piece(s). Only works when a video piece is selected.',
    section: 'Editing',
  },
  {
    keys: 'Ctrl / ⌘ + V',
    action: 'Paste',
    detail: 'Paste the copied piece(s) after the selected piece. Only works after a copy.',
    section: 'Editing',
  },
  {
    keys: 'Delete / Backspace',
    action: 'Delete selection',
    detail: 'Delete whatever is selected — a piece, overlay, sticker, PIP or music track. Does nothing when nothing is selected.',
    section: 'Editing',
  },
  {
    keys: 'S',
    action: 'Split at playhead',
    detail: 'Split the video at the playhead position.',
    section: 'Editing',
  },
  {
    keys: 'Space',
    action: 'Play / pause',
    detail: 'Toggle preview playback. Does not fire while a button is focused.',
    section: 'Playback',
  },
  {
    keys: '← / →',
    action: 'Nudge one frame',
    detail:
      'Move the selection one frame (1/30 s): a video piece shifts its source window, text / sticker / shape / PIP / music shift on the timeline. With no selection, the playhead moves one frame instead.',
    section: 'Timeline',
  },
]

const IMPLEMENTED_IN_ROUND_5: { name: string; detail: string; section: string }[] = [
  {
    name: 'Frame step buttons',
    detail:
      '−1f / +1f buttons beside the play button step the playhead exactly one frame (§17 item 44). No keyboard shortcut — the ← / → keys already move one frame when nothing is selected.',
    section: 'Playback',
  },
  {
    name: 'Timeline zoom presets',
    detail:
      'Fit / 1× / 2× / 4× buttons above the timeline (§17 item 42), alongside the zoom slider. No keyboard shortcut.',
    section: 'Timeline',
  },
  {
    name: 'Preview playback speed',
    detail:
      '0.25× / 0.5× / 1× / 2× buttons beside the play button (§17 item 43). No keyboard shortcut. This changes preview playback only, never the exported video speed.',
    section: 'Playback',
  },
]

export function EditorShortcutsPage() {
  const [query, setQuery] = useState('')

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return IMPLEMENTED
    return IMPLEMENTED.filter(
      (s) =>
        s.keys.toLowerCase().includes(q) ||
        s.action.toLowerCase().includes(q) ||
        s.detail.toLowerCase().includes(q) ||
        s.section.toLowerCase().includes(q),
    )
  }, [query])

  const filteredRound5 = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return IMPLEMENTED_IN_ROUND_5
    return IMPLEMENTED_IN_ROUND_5.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.detail.toLowerCase().includes(q) ||
        s.section.toLowerCase().includes(q),
    )
  }, [query])

  return (
    <div>
      <PageHeader
        title="Keyboard Shortcuts"
        subtitle="Every shortcut the Studio Editor actually implements. Shortcuts never fire while you are typing in a text field."
        icon={<Keyboard className="h-5 w-5" />}
      />

      <div className="relative mb-6 max-w-md">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--color-text-muted)]" />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search shortcuts…"
          aria-label="Search shortcuts"
          className="w-full rounded-lg border border-ink-border bg-ink-panel py-2 pl-9 pr-3 text-sm text-white"
        />
      </div>

      <h2 className="mb-2 text-sm font-semibold text-white">Implemented — round 4</h2>
      {filtered.length === 0 ? (
        <EmptyState
          title="No implemented shortcut matches"
          description="Try a different search — or check the “New in round 5” list below."
          icon={<Keyboard className="h-7 w-7" />}
        />
      ) : (
        <ul className="space-y-2">
          {filtered.map((s) => (
            <li
              key={`${s.keys}-${s.action}`}
              className="panel-royal flex flex-wrap items-center gap-3 p-3"
            >
              <kbd className="shrink-0 rounded-lg border border-ink-border bg-ink-panel px-2.5 py-1 font-mono text-xs font-semibold text-white">
                {s.keys}
              </kbd>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-white">
                  {s.action}
                  <span className="ml-2 rounded-full border border-ink-border px-2 py-0.5 text-[11px] font-medium text-[var(--color-text-muted)]">
                    {s.section}
                  </span>
                </p>
                <p className="mt-0.5 text-xs text-[var(--color-text-muted)]">{s.detail}</p>
              </div>
            </li>
          ))}
        </ul>
      )}

      <h2 className="mb-2 mt-8 text-sm font-semibold text-white">New in round 5 — implemented</h2>
      <p className="mb-3 text-xs text-[var(--color-text-muted)]">
        These three are part of the round-5 scope (§17 items 42–44) and are wired up
        in the editor as on-screen buttons — they have no keyboard shortcut, so they
        are listed here with their real controls instead of keys.
      </p>
      {filteredRound5.length === 0 ? (
        <EmptyState
          title="No round-5 item matches"
          description="Try a different search."
          icon={<Keyboard className="h-7 w-7" />}
        />
      ) : (
        <ul className="space-y-2">
          {filteredRound5.map((s) => (
            <li key={s.name} className="panel-royal flex flex-wrap items-center gap-3 p-3">
              <span className="shrink-0 rounded-lg border border-emerald-400/40 bg-emerald-400/10 px-2.5 py-1 text-xs font-semibold text-emerald-200">
                Implemented
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-white">
                  {s.name}
                  <span className="ml-2 rounded-full border border-ink-border px-2 py-0.5 text-[11px] font-medium text-[var(--color-text-muted)]">
                    {s.section}
                  </span>
                </p>
                <p className="mt-0.5 text-xs text-[var(--color-text-muted)]">{s.detail}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
