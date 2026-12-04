/**
 * Round 5, item 23 — Audio library PAGE (/editor/audio-library).
 * Music + SFX search through the existing Openverse client in
 * lib/mediaLibrary.ts (searchMusicTracks) — exactly the call the
 * editor uses, reused as-is, never re-implemented. Both tabs use the
 * same call with NO category param: Openverse rejects
 * category=sound with HTTP 400, and category=sound_effect matches
 * nothing (see mediaLibrary.ts) — the query terms select the sounds.
 * The SFX chips below are the editor's own SFX category words
 * (Editor.tsx, SFX_CATEGORIES, lines ~238-246): clicking one just
 * searches that word. Music chips are generic search-term
 * suggestions, not a catalogue category.
 * Favourites live in localStorage `magician-clipper.audio-favourites`.
 * "Add to project" stores the chosen track in localStorage under
 * `magician-clipper.pending-audio` and opens /editor (UI agent's
 * side reads and clears it). Search needs a sign-in — the client
 * says so honestly when there is no token.
 */
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Heart, Music, Play, Search, Volume2 } from 'lucide-react'
import { EmptyState } from '../components/EmptyState'
import { PageHeader } from '../components/PageHeader'
import { searchMusicTracks, type MusicTrackItem } from '../lib/mediaLibrary'

const FAVOURITES_KEY = 'magician-clipper.audio-favourites'
const PENDING_AUDIO_KEY = 'magician-clipper.pending-audio'

/** SFX search words — the editor's SFX categories (Editor.tsx SFX_CATEGORIES). */
const SFX_CHIPS = ['whoosh', 'pop', 'ding', 'riser', 'impact', 'ambient']
/** Music search-term suggestions (generic words, not catalogue categories). */
const MUSIC_CHIPS = ['upbeat', 'chill', 'cinematic', 'lo-fi', 'energetic', 'calm', 'happy', 'dramatic']

type AudioKind = 'music' | 'sfx'

function formatDuration(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) return '—'
  const total = Math.max(0, Math.round(seconds))
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

function loadFavourites(): MusicTrackItem[] {
  try {
    const raw = window.localStorage.getItem(FAVOURITES_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (t): t is MusicTrackItem =>
        !!t && typeof t === 'object' && typeof (t as MusicTrackItem).id === 'string',
    )
  } catch {
    return []
  }
}

export function EditorAudioLibraryPage() {
  const navigate = useNavigate()
  const [tab, setTab] = useState<AudioKind>('music')
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<MusicTrackItem[]>([])
  const [searched, setSearched] = useState(false)
  const [searching, setSearching] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [favourites, setFavourites] = useState<MusicTrackItem[]>(() => loadFavourites())

  // Switching tabs clears the results — music and SFX are different searches.
  useEffect(() => {
    setResults([])
    setSearched(false)
    setError(null)
    setQuery('')
  }, [tab])

  const runSearch = async (q: string) => {
    const term = q.trim()
    if (!term || searching) return
    setSearching(true)
    setError(null)
    setMessage(null)
    const res = await searchMusicTracks(term, 1)
    setSearching(false)
    if (!res.ok) {
      setResults([])
      setError(res.error)
    } else {
      setResults(res.items.slice(0, 12))
      if (res.items.length === 0) {
        setError(
          tab === 'sfx'
            ? 'No sound effects found — try a different word.'
            : 'No tracks found — try a different search.',
        )
      }
    }
    setSearched(true)
  }

  const toggleFavourite = (track: MusicTrackItem) => {
    setFavourites((current) => {
      const exists = current.some((t) => t.id === track.id)
      const next = exists
        ? current.filter((t) => t.id !== track.id)
        : [...current, track]
      try {
        window.localStorage.setItem(FAVOURITES_KEY, JSON.stringify(next))
      } catch {
        setMessage('Could not save favourites — browser storage is unavailable.')
      }
      return next
    })
  }

  const addToProject = (track: MusicTrackItem) => {
    try {
      window.localStorage.setItem(
        PENDING_AUDIO_KEY,
        JSON.stringify({ kind: tab, track }),
      )
    } catch {
      setMessage('Could not save the pending audio — browser storage is unavailable.')
      return
    }
    navigate('/editor')
  }

  const isFavourite = (id: string) => favourites.some((t) => t.id === id)
  const chips = tab === 'music' ? MUSIC_CHIPS : SFX_CHIPS

  const renderTrack = (track: MusicTrackItem) => {
    const fav = isFavourite(track.id)
    return (
      <li key={track.id} className="panel-royal p-4">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="truncate text-sm font-semibold text-white" title={track.title}>
              {track.title || 'Untitled track'}
            </h3>
            <p className="mt-0.5 truncate text-xs text-[var(--color-text-muted)]">
              {track.creator || 'Unknown creator'} · {formatDuration(track.duration_seconds)} ·{' '}
              {track.license_name || track.license || 'Licence unknown'}
              {track.commercial_use_allowed ? '' : ' · not cleared for commercial use'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => toggleFavourite(track)}
            aria-label={fav ? `Remove ${track.title} from favourites` : `Favourite ${track.title}`}
            aria-pressed={fav}
            title={fav ? 'Remove from favourites' : 'Add to favourites'}
            className={`shrink-0 rounded-full border p-2 ${
              fav
                ? 'border-pink-400/60 bg-pink-500/20 text-pink-300'
                : 'border-ink-border text-[var(--color-text-muted)] hover:bg-white/5 hover:text-white'
            }`}
          >
            <Heart className={`h-4 w-4 ${fav ? 'fill-current' : ''}`} />
          </button>
        </div>
        <audio controls preload="none" src={track.audio_url} className="mt-3 h-9 w-full" />
        <div className="mt-3">
          <button
            type="button"
            onClick={() => addToProject(track)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#7c3aed] via-[#d946ef] to-[#22d3ee] px-3 py-1.5 text-sm font-semibold text-white"
          >
            <Play className="h-4 w-4" aria-hidden />
            Add to project
          </button>
        </div>
      </li>
    )
  }

  return (
    <div>
      <PageHeader
        title="Audio Library"
        subtitle="Royalty-free music and sound effects from Openverse — search, preview, favourite, and add one to your edit. Only commercial + modification licences are ever offered."
        icon={<Music className="h-5 w-5" />}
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

      <div className="mb-4 flex flex-wrap items-center gap-2" role="group" aria-label="Audio type">
        {(
          [
            { id: 'music', label: 'Music' },
            { id: 'sfx', label: 'Sound effects' },
          ] as { id: AudioKind; label: string }[]
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            aria-pressed={tab === t.id}
            className={`rounded-full border px-4 py-1.5 text-sm font-semibold ${
              tab === t.id
                ? 'border-transparent bg-gradient-to-r from-[#7c3aed] via-[#d946ef] to-[#22d3ee] text-white'
                : 'border-ink-border text-white hover:bg-white/5'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <form
        className="mb-3 flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          void runSearch(query)
        }}
      >
        <div className="relative min-w-56 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--color-text-muted)]" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={tab === 'music' ? 'Search music…' : 'Search sound effects…'}
            aria-label={tab === 'music' ? 'Search music' : 'Search sound effects'}
            className="w-full rounded-lg border border-ink-border bg-ink-panel py-2 pl-9 pr-3 text-sm text-white"
          />
        </div>
        <button
          type="submit"
          disabled={!query.trim() || searching}
          className="rounded-xl bg-gradient-to-r from-[#7c3aed] via-[#d946ef] to-[#22d3ee] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
        >
          {searching ? 'Searching…' : 'Search'}
        </button>
      </form>

      <div className="mb-5 flex flex-wrap gap-2" aria-label="Popular searches">
        {chips.map((chip) => (
          <button
            key={chip}
            type="button"
            onClick={() => {
              setQuery(chip)
              void runSearch(chip)
            }}
            className="rounded-full border border-ink-border px-3 py-1 text-xs font-medium text-white hover:bg-white/5"
          >
            {chip}
          </button>
        ))}
      </div>

      {favourites.length > 0 ? (
        <section className="mb-6" aria-label="Favourites">
          <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold text-white">
            <Heart className="h-4 w-4 text-pink-300" />
            Favourites ({favourites.length})
          </h2>
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {favourites.map(renderTrack)}
          </ul>
        </section>
      ) : null}

      {!searched ? (
        <EmptyState
          title={tab === 'music' ? 'Search for music' : 'Search for a sound effect'}
          description={
            tab === 'music'
              ? 'Type a mood, genre or instrument above — or tap a popular search. Results come from Openverse, with their real licence shown on each track.'
              : 'Type a sound above — whoosh, pop, ding, riser, impact, ambient — or tap a chip. The search words themselves select the sound effects.'
          }
          icon={<Volume2 className="h-7 w-7" />}
        />
      ) : results.length === 0 ? (
        <EmptyState
          title="No results"
          description="Try a different search word."
          icon={<Volume2 className="h-7 w-7" />}
        />
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {results.map(renderTrack)}
        </ul>
      )}
    </div>
  )
}
