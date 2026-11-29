/**
 * Stock Library (Batch 21, 2026-11-29): properly licensed, free-
 * to-use stock clips and music the user can pick for a job.
 *
 * - Stock clips come from Pexels (free licence, no attribution
 *   required) and need the user's saved Stock Footage key — without
 *   one the tab says so honestly and links to Settings, instead of
 *   showing fake clips.
 * - Music comes from Openverse (keyless) and only ever offers
 *   tracks under a commercial + modification licence (CC BY, CC BY-SA,
 *   CC0, Public Domain Mark); a track whose licence forbids
 *   commercial use or derivatives is never listed, and every track
 *   shows its licence + attribution.
 * - "Use in a new job" opens the wizard with the pick loaded
 *   (?broll= for a clip, ?music= for a track — a search result is
 *   saved first, then opened by its saved id). Both are opt-in per
 *   job, never auto-added.
 */
import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Clapperboard, Download, Film, Music, Play, Search, Trash2 } from 'lucide-react'
import { EmptyState } from '../components/EmptyState'
import { PageHeader } from '../components/PageHeader'
import { StockFootageForm } from '../components/StockFootageForm'
import { formatDuration } from '../lib/format'
import {
  deleteSavedMusic,
  listSavedMusic,
  saveMusicTrack,
  searchMusicTracks,
  searchStockClips,
  type MusicTrackItem,
  type SavedMusicTrack,
  type StockClipItem,
} from '../lib/mediaLibrary'

type LibraryTab = 'stock' | 'music'

const TABS: { id: LibraryTab; label: string }[] = [
  { id: 'stock', label: 'Stock clips' },
  { id: 'music', label: 'Music' },
]

export function StockLibraryPage() {
  const navigate = useNavigate()
  const [tab, setTab] = useState<LibraryTab>('stock')
  const [query, setQuery] = useState('')
  const [orientation, setOrientation] = useState<'landscape' | 'portrait' | 'square' | ''>('')
  const [stockItems, setStockItems] = useState<StockClipItem[]>([])
  const [stockTotal, setStockTotal] = useState(0)
  const [musicItems, setMusicItems] = useState<MusicTrackItem[]>([])
  const [musicTotal, setMusicTotal] = useState(0)
  const [savedTracks, setSavedTracks] = useState<SavedMusicTrack[]>([])
  const [searched, setSearched] = useState(false)
  const [searching, setSearching] = useState(false)
  const [needsKey, setNeedsKey] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [savingId, setSavingId] = useState<string | null>(null)
  const [deletingId, setDeletingId] = useState<number | null>(null)

  const loadSaved = async () => {
    setSavedTracks(await listSavedMusic())
  }

  useEffect(() => {
    void loadSaved()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const runSearch = async () => {
    const q = query.trim()
    if (!q) {
      setError('Type something to search for first.')
      return
    }
    setSearching(true)
    setError(null)
    setMessage(null)
    setNeedsKey(false)
    if (tab === 'stock') {
      const result = await searchStockClips(q, orientation || undefined)
      setSearching(false)
      setSearched(true)
      if (!result.ok) {
        setStockItems([])
        setStockTotal(0)
        if (result.needsKey) {
          setNeedsKey(true)
        } else {
          setError(result.error)
        }
        return
      }
      setStockItems(result.items)
      setStockTotal(result.total)
    } else {
      const result = await searchMusicTracks(q)
      setSearching(false)
      setSearched(true)
      if (!result.ok) {
        setMusicItems([])
        setMusicTotal(0)
        setError(result.error)
        return
      }
      setMusicItems(result.items)
      setMusicTotal(result.total)
    }
  }

  const saveAndUseMusic = async (track: MusicTrackItem) => {
    setSavingId(track.id)
    setError(null)
    const result = await saveMusicTrack(track)
    setSavingId(null)
    if (!result.ok) {
      setError(result.error)
      return
    }
    void loadSaved()
    navigate(`/clipper?music=${result.track.id}`)
  }

  const saveMusic = async (track: MusicTrackItem) => {
    setSavingId(track.id)
    setError(null)
    const result = await saveMusicTrack(track)
    setSavingId(null)
    if (!result.ok) {
      setError(result.error)
      return
    }
    void loadSaved()
    setMessage(`“${result.track.title}” saved to your music.`)
  }

  const deleteMusic = async (track: SavedMusicTrack) => {
    if (!window.confirm(`Delete “${track.title}” from your saved music? This cannot be undone.`)) {
      return
    }
    setDeletingId(track.id)
    setError(null)
    const result = await deleteSavedMusic(track.id)
    setDeletingId(null)
    if (!result.ok) {
      setError(result.error)
      return
    }
    setSavedTracks((current) => current.filter((t) => t.id !== track.id))
    setMessage(`“${track.title}” deleted.`)
  }

  const switchTab = (next: LibraryTab) => {
    setTab(next)
    setSearched(false)
    setStockItems([])
    setMusicItems([])
    setNeedsKey(false)
    setError(null)
    setMessage(null)
  }

  return (
    <div>
      <PageHeader
        title="Stock Library"
        subtitle="Free-to-use stock clips and music, with the licence shown on every item — pick one for a job."
        icon={<Clapperboard className="h-5 w-5" />}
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

      {/* Batch 22 (2026-11-29): the Pexels key setup moved here from
          Settings — connect Pexels on this page instead of going to
          Settings. The search/library logic below is untouched. */}
      <div id="connect-pexels" className="mb-5 rounded-2xl border border-ink-border bg-ink-panel p-5">
        <h2 className="text-base font-semibold text-white">Connect Pexels</h2>
        <p className="mt-1 text-sm text-[var(--color-text-muted)]">
          Stock clips come from Pexels — connect your free key here and the search below will work.
        </p>
        <div className="mt-4">
          <StockFootageForm />
        </div>
      </div>

      <div className="mb-4 flex gap-2">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => switchTab(t.id)}
            className={`rounded-xl px-4 py-2 text-sm font-medium ${
              tab === t.id
                ? 'bg-gradient-to-r from-[#7c3aed] via-[#d946ef] to-[#22d3ee] text-white'
                : 'border border-ink-border text-white hover:bg-white/5'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="mb-5 flex flex-wrap items-center gap-2">
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void runSearch()
          }}
          placeholder={tab === 'stock' ? 'Search stock clips — e.g. ocean, city night…' : 'Search music — e.g. upbeat, calm piano…'}
          aria-label={tab === 'stock' ? 'Search stock clips' : 'Search music'}
          className="min-w-0 flex-1 rounded-xl border border-ink-border bg-ink-panel px-3 py-2 text-sm text-white"
        />
        {tab === 'stock' ? (
          <select
            value={orientation}
            onChange={(e) =>
              setOrientation(e.target.value as 'landscape' | 'portrait' | 'square' | '')
            }
            aria-label="Clip orientation"
            className="rounded-xl border border-ink-border bg-ink-panel px-3 py-2 text-sm text-white"
          >
            <option value="">Any orientation</option>
            <option value="landscape">Landscape</option>
            <option value="portrait">Portrait</option>
            <option value="square">Square</option>
          </select>
        ) : null}
        <button
          type="button"
          disabled={searching}
          onClick={() => void runSearch()}
          className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#7c3aed] via-[#d946ef] to-[#22d3ee] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
        >
          <Search className="h-4 w-4" aria-hidden />
          {searching ? 'Searching…' : 'Search'}
        </button>
      </div>

      {tab === 'stock' ? (
        needsKey ? (
          <EmptyState
            title="No Pexels key saved yet"
            description="Stock clips come from Pexels, which needs a free API key. Get one at pexels.com/api (free) and paste it in the Connect Pexels card above — then this search will work."
            icon={<Film className="h-7 w-7" />}
            action={
              <a
                href="#connect-pexels"
                className="rounded-xl bg-gradient-to-r from-[#7c3aed] via-[#d946ef] to-[#22d3ee] px-4 py-2 text-sm font-semibold text-white"
              >
                Connect Pexels above
              </a>
            }
          />
        ) : !searched ? (
          <EmptyState
            title="Search Pexels stock clips"
            description="Free clips under the Pexels Licence — free for personal and commercial use, no attribution required. Pick one and use it in a new job as the B-roll clip."
            icon={<Film className="h-7 w-7" />}
          />
        ) : stockItems.length === 0 ? (
          <EmptyState
            title="No clips found"
            description={`Nothing on Pexels matched “${query.trim()}”. Try a different word.`}
            icon={<Film className="h-7 w-7" />}
          />
        ) : (
          <>
            <p className="mb-3 text-xs text-[var(--color-text-muted)]">
              {stockTotal > 0 ? `${stockTotal.toLocaleString()} clips on Pexels — showing ${stockItems.length}. ` : ''}
              Pexels Licence — free for personal and commercial use.
            </p>
            <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {stockItems.map((item) => (
                <li key={item.id} className="overflow-hidden rounded-2xl border border-ink-border bg-ink-panel">
                  {item.preview_url ? (
                    <img
                      src={item.preview_url}
                      alt={item.title}
                      loading="lazy"
                      className="aspect-video w-full object-cover"
                    />
                  ) : (
                    <div className="flex aspect-video w-full items-center justify-center bg-white/5">
                      <Film className="h-8 w-8 text-[var(--color-text-muted)]" aria-hidden />
                    </div>
                  )}
                  <div className="p-3">
                    <p className="truncate text-sm font-medium text-white">{item.title}</p>
                    <p className="mt-0.5 text-xs text-[var(--color-text-muted)]">
                      by {item.author}
                      {item.duration_seconds != null ? ` • ${formatDuration(item.duration_seconds)}` : ''}
                      {item.width && item.height ? ` • ${item.width}×${item.height}` : ''}
                    </p>
                    <p className="mt-0.5 text-xs text-[var(--color-text-muted)]">{item.license}</p>
                    <Link
                      to={`/clipper?broll=${encodeURIComponent(item.file_url)}&broll_title=${encodeURIComponent(item.title)}`}
                      className="mt-3 inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#7c3aed] via-[#d946ef] to-[#22d3ee] px-3 py-1.5 text-sm font-semibold text-white"
                    >
                      <Play className="h-4 w-4" aria-hidden />
                      Use in a new job
                    </Link>
                  </div>
                </li>
              ))}
            </ul>
          </>
        )
      ) : (
        <>
          {!searched ? (
            <EmptyState
              title="Search free music"
              description="Tracks from Openverse — only licences that allow commercial use and modification are ever listed, and every track shows its licence and attribution. Save one to your music, then use it as a job's music bed."
              icon={<Music className="h-7 w-7" />}
            />
          ) : musicItems.length === 0 ? (
            <EmptyState
              title="No tracks found"
              description={`Nothing matched “${query.trim()}” under a commercial + modification licence. Try a different word — tracks under licences that forbid commercial use or derivatives are never listed here.`}
              icon={<Music className="h-7 w-7" />}
            />
          ) : (
            <>
              <p className="mb-3 text-xs text-[var(--color-text-muted)]">
                {musicTotal > 0 ? `${musicTotal.toLocaleString()} tracks — showing ${musicItems.length}. ` : ''}
                Only commercial + modification licences are listed.
              </p>
              <ul className="space-y-3">
                {musicItems.map((item) => (
                  <li key={item.id} className="rounded-2xl border border-ink-border bg-ink-panel p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-white">
                          {item.title}
                          {item.creator ? <span className="font-normal text-[var(--color-text-muted)]"> — {item.creator}</span> : ''}
                        </p>
                        <p className="mt-0.5 text-xs text-[var(--color-text-muted)]">
                          {item.license_name}
                          {item.duration_seconds != null ? ` • ${formatDuration(item.duration_seconds)}` : ''}
                          {` • ${item.provider}`}
                        </p>
                        <audio controls preload="none" src={item.audio_url} className="mt-2 w-full max-w-md" />
                      </div>
                      <div className="flex shrink-0 flex-col gap-2">
                        <button
                          type="button"
                          disabled={savingId === item.id}
                          onClick={() => void saveAndUseMusic(item)}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#7c3aed] via-[#d946ef] to-[#22d3ee] px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50"
                        >
                          <Play className="h-4 w-4" aria-hidden />
                          {savingId === item.id ? 'Saving…' : 'Use in a new job'}
                        </button>
                        <button
                          type="button"
                          disabled={savingId === item.id}
                          onClick={() => void saveMusic(item)}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-ink-border px-3 py-1.5 text-sm text-white hover:bg-white/5 disabled:opacity-50"
                        >
                          <Download className="h-4 w-4" aria-hidden />
                          Save to my music
                        </button>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            </>
          )}

          <h2 className="mb-3 mt-8 text-base font-semibold text-white">My saved music</h2>
          {savedTracks.length === 0 ? (
            <p className="text-sm text-[var(--color-text-muted)]">
              Nothing saved yet — search above and save a track to keep it here for your jobs.
            </p>
          ) : (
            <ul className="space-y-3">
              {savedTracks.map((track) => (
                <li key={track.id} className="rounded-2xl border border-ink-border bg-ink-panel p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-white">
                        {track.title}
                        {track.creator ? <span className="font-normal text-[var(--color-text-muted)]"> — {track.creator}</span> : ''}
                      </p>
                      <p className="mt-0.5 text-xs text-[var(--color-text-muted)]">
                        {track.license_name}
                        {track.duration_seconds != null ? ` • ${formatDuration(track.duration_seconds)}` : ''}
                      </p>
                      <p className="mt-0.5 text-xs text-[var(--color-text-muted)]">{track.attribution}</p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <Link
                        to={`/clipper?music=${track.id}`}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#7c3aed] via-[#d946ef] to-[#22d3ee] px-3 py-1.5 text-sm font-semibold text-white"
                      >
                        <Play className="h-4 w-4" aria-hidden />
                        Use in a new job
                      </Link>
                      <button
                        type="button"
                        disabled={deletingId === track.id}
                        onClick={() => void deleteMusic(track)}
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
        </>
      )}
    </div>
  )
}
