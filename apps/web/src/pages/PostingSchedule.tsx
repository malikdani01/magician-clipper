/**
 * Batch 18 (2026-11-28): Posting schedule — the calendar/queue
 * for scheduled posts. Scheduling side ONLY: nothing posts
 * automatically. The user schedules a Ready clip from its job
 * page, posts it themselves from their phone, then marks it
 * Posted here (or Cancels / reschedules it). A row whose time
 * has passed without being marked Posted shows "Overdue" —
 * honestly, the post did not go out by itself.
 */

import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { CalendarDays } from 'lucide-react'
import { PageHeader } from '../components/PageHeader'
import {
  listScheduledPosts,
  postNowScheduledPost,
  updateScheduledPost,
  type ScheduledPost,
  type ScheduledPostStatus,
} from '../lib/schedule'
import { getBestTimeToPost, type BestTimeResult } from '../lib/bestTime'

type Tab = 'scheduled' | 'posted' | 'cancelled' | 'failed'

const TABS: { id: Tab; label: string }[] = [
  { id: 'scheduled', label: 'Upcoming' },
  { id: 'posted', label: 'Posted' },
  { id: 'failed', label: 'Failed' },
  { id: 'cancelled', label: 'Cancelled' },
]

const EMPTY_TEXT: Record<Tab, string> = {
  scheduled: 'No posts scheduled yet — schedule one from a Ready clip on its job page.',
  posted: 'No posts marked Posted yet — post a scheduled clip from your phone, then mark it Posted here.',
  failed: 'No failed posts — a Post-now attempt the platform refused lands here with the exact reason.',
  cancelled: 'No cancelled posts.',
}

export function PostingSchedulePage() {
  const [tab, setTab] = useState<Tab>('scheduled')
  const [posts, setPosts] = useState<ScheduledPost[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [reschedulingId, setReschedulingId] = useState<number | null>(null)
  const [rescheduleWhen, setRescheduleWhen] = useState('')
  const [actingId, setActingId] = useState<number | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  // Batch 25: best time to post — general guidance, labelled as
  // such; per-account learning needs connected analytics (not
  // connected yet — the card says so honestly).
  const [bestTime, setBestTime] = useState<BestTimeResult | null>(null)
  const [bestTimeTab, setBestTimeTab] = useState<'tiktok' | 'instagram' | 'youtube_shorts'>('tiktok')

  useEffect(() => {
    let cancelled = false
    void getBestTimeToPost().then((r) => {
      if (!cancelled) setBestTime(r)
    })
    return () => {
      cancelled = true
    }
  }, [])

  const load = useCallback(async (status: ScheduledPostStatus) => {
    setLoading(true)
    setError(null)
    setReschedulingId(null)
    setActionError(null)
    try {
      setPosts(await listScheduledPosts({ status }))
    } catch {
      setError('Could not load the schedule.')
    }
    setLoading(false)
  }, [])

  useEffect(() => {
    void load(tab)
  }, [tab, load])

  const act = async (
    id: number,
    patch: { scheduled_at?: string; status?: ScheduledPostStatus },
  ) => {
    setActingId(id)
    setActionError(null)
    const result = await updateScheduledPost(id, patch)
    setActingId(null)
    if (!result.ok) {
      setActionError(result.error)
      return
    }
    setReschedulingId(null)
    setRescheduleWhen('')
    void load(tab)
  }

  // Batch 26: Post now — the user's explicit post attempt for one
  // row, through its connected account. The server records the
  // outcome on the row (posted + reference, or failed + the exact
  // reason); the row moves tabs accordingly.
  const postNow = async (id: number) => {
    setActingId(id)
    setActionError(null)
    const result = await postNowScheduledPost(id)
    setActingId(null)
    if (!result.ok) {
      setActionError(result.error)
      void load(tab)
      return
    }
    void load(tab)
  }

  const formatWhen = (iso: string) =>
    new Date(iso).toLocaleString(undefined, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })

  const nowLocal = new Date(Date.now() - new Date().getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16)

  return (
    <div>
      <PageHeader
        title="Posting Schedule"
        subtitle="Your posting queue — schedule here, post from your phone, then mark Posted."
      />
      <p className="mt-3 rounded-xl border border-ink-border bg-ink-panel px-4 py-3 text-sm text-[var(--color-text-muted)]">
        Post now publishes a clip from here through its connected account — or post from your phone
        and mark Posted. Nothing is posted automatically, and a post without a connected account is
        refused with the reason instead of pretending to go out.
      </p>

      {/* Batch 25: best time to post — per-platform general
          guidance, labelled as general; per-account learning only
          when analytics is connected (it is not — the card says
          "Not connected yet" instead of inventing numbers). */}
      <div className="mt-4 rounded-2xl border border-ink-border bg-ink-panel p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-white">Best time to post</h2>
          <span className="rounded-full border border-amber-500/40 bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-amber-300">
            General guidance
          </span>
        </div>
        {bestTime == null ? (
          <p className="mt-2 text-sm text-[var(--color-text-muted)]">Loading best times…</p>
        ) : !bestTime.ok ? (
          <p className="mt-2 text-sm text-red-400">{bestTime.error}</p>
        ) : (
          <>
            <div className="mt-3 flex gap-2" role="tablist" aria-label="Best time platform">
              {bestTime.platforms.map((p) => (
                <button
                  key={p.platform}
                  type="button"
                  role="tab"
                  aria-selected={bestTimeTab === p.platform}
                  onClick={() => setBestTimeTab(p.platform)}
                  className={`rounded-full border px-3 py-1.5 text-xs font-semibold ${
                    bestTimeTab === p.platform
                      ? 'border-fuchsia-500/60 bg-fuchsia-500/15 text-white'
                      : 'border-ink-border bg-ink-panel2 text-[var(--color-text-muted)] hover:bg-ink-panel2'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
            {bestTime.platforms
              .filter((p) => p.platform === bestTimeTab)
              .map((p) => (
                <div key={p.platform} className="mt-3">
                  <ul className="space-y-1.5">
                    {p.windows.map((w) => (
                      <li key={`${w.days}-${w.times}`} className="flex items-baseline gap-2 text-sm">
                        <span className="w-36 shrink-0 font-medium text-white">{w.days}</span>
                        <span className="text-[var(--color-text-muted)]">
                          {w.times}
                          {w.note ? ` — ${w.note}` : ''}
                        </span>
                      </li>
                    ))}
                  </ul>
                  <p className="mt-2 text-xs text-[var(--color-text-muted)]">{p.note}</p>
                </div>
              ))}
            <p className="mt-3 rounded-xl border border-ink-border bg-ink-panel2 px-3 py-2 text-xs text-[var(--color-text-muted)]">
              Your account — <span className="font-medium text-white">Not connected yet</span>. Per-account best
              times need platform analytics connected —{' '}
              <Link to="/accounts" className="text-white underline">
                connect an account
              </Link>{' '}
              — until then these are general best times for {bestTime.timezone === 'Asia/Karachi' ? 'Pakistan time (PKT)' : bestTime.timezone},
              not your audience&apos;s actual habits.
            </p>
          </>
        )}
      </div>

      <div className="mt-4 flex gap-2" role="tablist" aria-label="Scheduled posts filter">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`rounded-full border px-4 py-2 text-sm font-semibold ${
              tab === t.id
                ? 'border-fuchsia-500/60 bg-fuchsia-500/15 text-white'
                : 'border-ink-border bg-ink-panel text-[var(--color-text-muted)] hover:bg-ink-panel2'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {actionError ? (
        <p className="mt-3 text-sm text-red-400">{actionError}</p>
      ) : null}

      {loading ? (
        <p className="mt-4 text-sm text-[var(--color-text-muted)]">Loading…</p>
      ) : error ? (
        <p className="mt-4 text-sm text-red-400">{error}</p>
      ) : posts.length === 0 ? (
        <p className="mt-4 text-sm text-[var(--color-text-muted)]">{EMPTY_TEXT[tab]}</p>
      ) : (
        <ul className="mt-4 space-y-3">
          {posts.map((post) => {
            const overdue =
              post.status === 'scheduled' &&
              new Date(post.scheduled_at).getTime() < Date.now()
            const isRescheduling = reschedulingId === post.id
            return (
              <li
                key={post.id}
                className="rounded-2xl border border-ink-border bg-ink-panel p-4"
              >
                <div className="flex flex-wrap items-center gap-3">
                  <CalendarDays className="h-5 w-5 shrink-0 text-brand-light" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold text-white">
                      {post.clip_title ?? `Clip #${post.clip_id}`}
                    </p>
                    <p className="mt-0.5 text-sm text-[var(--color-text-muted)]">
                      {post.platform === 'tiktok' ? 'TikTok' : 'Instagram'} ·{' '}
                      {formatWhen(post.scheduled_at)}
                      {post.job_id != null ? (
                        <>
                          {' · '}
                          <Link
                            to={`/jobs/${post.job_id}`}
                            className="text-white underline"
                          >
                            Job #{post.job_id}
                          </Link>
                        </>
                      ) : null}
                    </p>
                  </div>
                  {post.status === 'scheduled' ? (
                    <span className="rounded-full border border-emerald-500/40 bg-emerald-500/10 px-3 py-1 text-xs font-semibold text-emerald-300">
                      {overdue ? 'Overdue' : 'Scheduled'}
                    </span>
                  ) : post.status === 'posted' ? (
                    <span className="rounded-full border border-sky-500/40 bg-sky-500/10 px-3 py-1 text-xs font-semibold text-sky-300">
                      Posted
                    </span>
                  ) : post.status === 'failed' ? (
                    <span className="rounded-full border border-red-500/40 bg-red-500/10 px-3 py-1 text-xs font-semibold text-red-300">
                      Failed
                    </span>
                  ) : (
                    <span className="rounded-full border border-ink-border bg-ink-panel2 px-3 py-1 text-xs font-semibold text-[var(--color-text-muted)]">
                      Cancelled
                    </span>
                  )}
                </div>
                {post.connected_account ? (
                  <p className="mt-1 text-xs text-[var(--color-text-muted)]">
                    Account: {post.connected_account.account_handle ?? post.connected_account.account_name ?? 'Connected account'}
                    {post.connected_account.status !== 'connected' ? ` (${post.connected_account.status})` : ''}
                  </p>
                ) : (
                  <p className="mt-1 text-xs text-[var(--color-text-muted)]">
                    No account attached —{' '}
                    <Link to="/accounts" className="text-white underline">
                      connect one
                    </Link>{' '}
                    to post from here.
                  </p>
                )}
                {post.status === 'failed' && post.post_error ? (
                  <p className="mt-1 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
                    {post.post_error}
                  </p>
                ) : null}
                {post.status === 'posted' && post.post_reference ? (
                  <p className="mt-1 text-xs text-[var(--color-text-muted)]">
                    Platform reference: {post.post_reference}
                  </p>
                ) : null}
                {post.status === 'scheduled' || post.status === 'failed' ? (
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={actingId === post.id}
                      onClick={() => void postNow(post.id)}
                      title={
                        post.connected_account
                          ? `Publish this clip publicly on ${post.platform === 'tiktok' ? 'TikTok' : 'Instagram'} via ${post.connected_account.account_handle ?? post.connected_account.account_name ?? 'the connected account'}`
                          : 'Attach a connected account first — Post now is refused without one.'
                      }
                      className="rounded-xl bg-fuchsia-600 px-4 py-2 text-sm font-semibold text-white hover:bg-fuchsia-500 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {actingId === post.id ? 'Posting…' : 'Post now'}
                    </button>
                    {isRescheduling ? (
                      <>
                        <input
                          type="datetime-local"
                          value={rescheduleWhen}
                          min={nowLocal}
                          onChange={(e) => setRescheduleWhen(e.target.value)}
                          aria-label="New date and time"
                          className="rounded-xl border border-ink-border bg-ink-panel px-3 py-2 text-sm text-white"
                        />
                        <button
                          type="button"
                          disabled={actingId === post.id || !rescheduleWhen}
                          onClick={() => {
                            if (!rescheduleWhen) return
                            if (new Date(rescheduleWhen).getTime() <= Date.now()) {
                              setActionError('Pick a future date and time.')
                              return
                            }
                            void act(post.id, {
                              scheduled_at: new Date(rescheduleWhen).toISOString(),
                            })
                          }}
                          className="rounded-xl border border-ink-border px-4 py-2 text-sm font-semibold text-white hover:bg-ink-panel2 disabled:opacity-50"
                        >
                          {actingId === post.id ? 'Saving…' : 'Save new time'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setReschedulingId(null)
                            setRescheduleWhen('')
                          }}
                          className="text-sm text-[var(--color-text-muted)] underline"
                        >
                          Cancel
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setReschedulingId(post.id)
                          setRescheduleWhen('')
                          setActionError(null)
                        }}
                        className="rounded-xl border border-ink-border px-4 py-2 text-sm font-semibold text-white hover:bg-ink-panel2"
                      >
                        Reschedule
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={actingId === post.id}
                      onClick={() => void act(post.id, { status: 'posted' })}
                      className="rounded-xl border border-ink-border px-4 py-2 text-sm font-semibold text-white hover:bg-ink-panel2 disabled:opacity-50"
                    >
                      {actingId === post.id ? 'Saving…' : 'Mark posted'}
                    </button>
                    <button
                      type="button"
                      disabled={actingId === post.id}
                      onClick={() => void act(post.id, { status: 'cancelled' })}
                      className="text-sm text-[var(--color-text-muted)] underline disabled:opacity-50"
                    >
                      Cancel post
                    </button>
                  </div>
                ) : null}
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
