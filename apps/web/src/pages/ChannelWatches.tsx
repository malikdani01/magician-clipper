/**
 * Batch 25 (2026-12-01): Channel Watches page — paste a YouTube
 * channel or TikTok profile URL and the system watches it, auto-
 * creating a job (with the settings below) when a new video
 * uploads. Never a duplicate job for the same video.
 *
 * Honest limits, shown on the page: YouTube detection is real
 * (public RSS feed); TikTok detection goes through tikwm and is
 * limited from this server — a watch whose checks cannot reach
 * TikTok records the exact error on the row instead of guessing.
 * A YouTube auto-job may still fail at download (yt-dlp is
 * bot-blocked from this server) — the note on the created job
 * says so, same as a manual YouTube link job.
 */
import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Eye, Loader2, Pause, Play, Trash2 } from 'lucide-react'
import { PageHeader } from '../components/PageHeader'
import { Dropdown } from '../components/Dropdown'
import {
  checkChannelWatch,
  createChannelWatch,
  deleteChannelWatch,
  getChannelWatch,
  listChannelWatches,
  updateChannelWatch,
  type ChannelWatch,
  type ChannelWatchDetection,
} from '../lib/channelWatches'
import { useProjects } from '../state/projects'

function formatWhen(iso: string | null): string {
  if (!iso) return 'Never'
  return new Date(iso).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function WatchDetections({ watchId }: { watchId: number }) {
  const [open, setOpen] = useState(false)
  const [detections, setDetections] = useState<ChannelWatchDetection[] | null>(null)
  const [loading, setLoading] = useState(false)

  const load = async () => {
    setLoading(true)
    const result = await getChannelWatch(watchId)
    setLoading(false)
    if (result.ok) setDetections(result.detections)
  }

  return (
    <div className="mt-2">
      <button
        type="button"
        onClick={() => {
          if (!open && detections === null) void load()
          setOpen((o) => !o)
        }}
        className="text-xs text-[var(--color-text-muted)] underline hover:text-white"
      >
        {open ? 'Hide detected videos' : 'Show detected videos'}
      </button>
      {open ? (
        loading ? (
          <p className="mt-1 text-xs text-[var(--color-text-muted)]">Loading…</p>
        ) : detections == null || detections.length === 0 ? (
          <p className="mt-1 text-xs text-[var(--color-text-muted)]">No videos detected yet.</p>
        ) : (
          <ul className="mt-1 space-y-1">
            {detections.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center gap-2 text-xs">
                <span className="min-w-0 flex-1 truncate text-white">
                  {d.video_title ?? d.video_id}
                </span>
                {d.job_id != null ? (
                  <Link to={`/jobs/${d.job_id}`} className="shrink-0 underline hover:text-white">
                    Job #{d.job_id}
                  </Link>
                ) : (
                  <span className="shrink-0 text-[var(--color-text-muted)]">no job</span>
                )}
              </li>
            ))}
          </ul>
        )
      ) : null}
    </div>
  )
}

export function ChannelWatchesPage() {
  const { projects } = useProjects()
  const serverProjects = projects.filter((p) => p.laravelId != null)
  const [watches, setWatches] = useState<ChannelWatch[] | null>(null)
  const [loading, setLoading] = useState(true)

  const [channelUrl, setChannelUrl] = useState('')
  const [projectId, setProjectId] = useState('')
  const [platform, setPlatform] = useState<'tiktok' | 'instagram'>('tiktok')
  const [aspect, setAspect] = useState<'9:16' | '16:9' | '1:1' | '4:5'>('9:16')
  const [clipCount, setClipCount] = useState(3)
  const [durationSeconds, setDurationSeconds] = useState(20)
  const [captions, setCaptions] = useState(false)
  const [intervalMinutes, setIntervalMinutes] = useState(60)
  const [creating, setCreating] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)

  const [checkingId, setCheckingId] = useState<number | null>(null)
  const [actingId, setActingId] = useState<number | null>(null)
  const [rowError, setRowError] = useState<string | null>(null)
  const [rowMessage, setRowMessage] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setWatches(await listChannelWatches())
    setLoading(false)
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    if (!projectId && serverProjects.length > 0) {
      setProjectId(String(serverProjects[0].laravelId))
    }
  }, [projectId, serverProjects])

  const submit = async () => {
    setFormError(null)
    const pid = Number(projectId)
    if (!channelUrl.trim()) {
      setFormError('Paste a channel or profile URL first.')
      return
    }
    if (!pid) {
      setFormError('Pick a project for the auto-created jobs.')
      return
    }
    setCreating(true)
    const result = await createChannelWatch({
      channel_url: channelUrl.trim(),
      project_id: pid,
      platform,
      aspect_ratio: aspect,
      clip_count: clipCount,
      duration_mode: 'exact',
      duration_seconds: durationSeconds,
      captions_enabled: captions,
      check_interval_minutes: intervalMinutes,
    })
    setCreating(false)
    if (!result.ok) {
      setFormError(result.error)
      return
    }
    setChannelUrl('')
    setRowMessage(`Watching ${result.watch.channel_title ?? result.watch.channel_ref} — a job is created when a new video uploads.`)
    void load()
  }

  return (
    <div>
      <PageHeader
        title="Channel Watches"
        subtitle="Watch a channel — a job is auto-created when a new video uploads. Never a duplicate for the same video."
      />

      <div className="mt-4 rounded-2xl border border-ink-border bg-ink-panel p-4">
        <h2 className="text-sm font-semibold text-white">Watch a channel</h2>
        <p className="mt-1 text-xs text-[var(--color-text-muted)]">
          YouTube detection works (public feed). TikTok detection is limited from this server — if a TikTok
          check cannot reach TikTok, the watch records the exact error instead of guessing. A YouTube auto-job
          may still fail at download (YouTube blocks downloads from this server) — the job note says so.
        </p>
        <div className="mt-3 space-y-3">
          <label className="block">
            <span className="text-xs font-medium text-white">Channel or profile URL</span>
            <input
              type="url"
              value={channelUrl}
              onChange={(e) => setChannelUrl(e.target.value)}
              placeholder="https://www.youtube.com/@YouTube or https://www.tiktok.com/@tiktok"
              className="mt-1 w-full rounded-xl border border-ink-border bg-ink-panel2 px-3 py-2 text-sm text-white placeholder:text-[var(--color-text-muted)]"
            />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="text-xs font-medium text-white">Project for new jobs</span>
              <div className="mt-1">
                <Dropdown
                  value={projectId}
                  options={serverProjects.map((p) => ({ value: String(p.laravelId), label: p.title }))}
                  onChange={setProjectId}
                  ariaLabel="Project for new jobs"
                />
              </div>
            </label>
            <label className="block">
              <span className="text-xs font-medium text-white">Clip platform</span>
              <div className="mt-1">
                <Dropdown
                  value={platform}
                  options={[
                    { value: 'tiktok', label: 'TikTok' },
                    { value: 'instagram', label: 'Instagram' },
                  ]}
                  onChange={(v) => setPlatform(v as 'tiktok' | 'instagram')}
                  ariaLabel="Clip platform"
                />
              </div>
            </label>
            <label className="block">
              <span className="text-xs font-medium text-white">Aspect ratio</span>
              <div className="mt-1">
                <Dropdown
                  value={aspect}
                  options={[
                    { value: '9:16', label: '9:16 (vertical)' },
                    { value: '16:9', label: '16:9 (widescreen)' },
                    { value: '1:1', label: '1:1 (square)' },
                    { value: '4:5', label: '4:5' },
                  ]}
                  onChange={(v) => setAspect(v as '9:16' | '16:9' | '1:1' | '4:5')}
                  ariaLabel="Aspect ratio"
                />
              </div>
            </label>
            <label className="block">
              <span className="text-xs font-medium text-white">Clips per video</span>
              <input
                type="number"
                min={1}
                max={10}
                value={clipCount}
                onChange={(e) => setClipCount(Math.max(1, Math.min(10, Number(e.target.value) || 1)))}
                className="mt-1 w-full rounded-xl border border-ink-border bg-ink-panel2 px-3 py-2 text-sm text-white"
              />
            </label>
            <label className="block">
              <span className="text-xs font-medium text-white">Clip length (seconds, exact)</span>
              <input
                type="number"
                min={5}
                max={180}
                value={durationSeconds}
                onChange={(e) => setDurationSeconds(Math.max(5, Math.min(180, Number(e.target.value) || 20)))}
                className="mt-1 w-full rounded-xl border border-ink-border bg-ink-panel2 px-3 py-2 text-sm text-white"
              />
            </label>
            <label className="block">
              <span className="text-xs font-medium text-white">Check every (minutes, min 30)</span>
              <input
                type="number"
                min={30}
                max={1440}
                value={intervalMinutes}
                onChange={(e) => setIntervalMinutes(Math.max(30, Math.min(1440, Number(e.target.value) || 60)))}
                className="mt-1 w-full rounded-xl border border-ink-border bg-ink-panel2 px-3 py-2 text-sm text-white"
              />
            </label>
          </div>
          <label className="flex items-center gap-2 text-sm text-white">
            <input
              type="checkbox"
              checked={captions}
              onChange={(e) => setCaptions(e.target.checked)}
              className="h-4 w-4 accent-fuchsia-500"
            />
            Captions on for auto-created jobs (default off)
          </label>
          {formError ? (
            <p className="rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-200">{formError}</p>
          ) : null}
          <button
            type="button"
            onClick={() => void submit()}
            disabled={creating}
            className="rounded-xl bg-fuchsia-600 px-4 py-2 text-sm font-semibold text-white hover:bg-fuchsia-500 disabled:opacity-50"
          >
            {creating ? 'Watching…' : 'Watch this channel'}
          </button>
        </div>
      </div>

      {rowMessage ? (
        <p className="mt-3 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">{rowMessage}</p>
      ) : null}
      {rowError ? (
        <p className="mt-3 rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-200">{rowError}</p>
      ) : null}

      <div className="mt-4">
        {loading ? (
          <p className="flex items-center gap-2 text-sm text-[var(--color-text-muted)]">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Loading watches…
          </p>
        ) : watches == null || watches.length === 0 ? (
          <p className="text-sm text-[var(--color-text-muted)]">
            No channels watched yet — paste a channel URL above to start watching.
          </p>
        ) : (
          <ul className="space-y-3">
            {watches.map((watch) => (
              <li key={watch.id} className="rounded-2xl border border-ink-border bg-ink-panel p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-white">
                      {watch.channel_title ?? watch.channel_ref}
                    </p>
                    <p className="truncate text-xs text-[var(--color-text-muted)]">{watch.channel_url}</p>
                  </div>
                  <span
                    className={`shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                      watch.status === 'active'
                        ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                        : 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                    }`}
                  >
                    {watch.status === 'active' ? 'Watching' : 'Paused'} · {watch.platform}
                  </span>
                </div>
                <dl className="mt-2 space-y-1 text-xs text-[var(--color-text-muted)]">
                  <div className="flex gap-2">
                    <dt className="w-28 shrink-0 font-medium text-white">Last video seen</dt>
                    <dd className="min-w-0 truncate">{watch.last_seen_video_title ?? 'None yet'}</dd>
                  </div>
                  <div className="flex gap-2">
                    <dt className="w-28 shrink-0 font-medium text-white">Last checked</dt>
                    <dd>{formatWhen(watch.last_checked_at)}</dd>
                  </div>
                  <div className="flex gap-2">
                    <dt className="w-28 shrink-0 font-medium text-white">Check every</dt>
                    <dd>{watch.check_interval_minutes} min · {watch.detections_count} video{watch.detections_count === 1 ? '' : 's'} detected</dd>
                  </div>
                  {watch.last_error ? (
                    <div className="flex gap-2">
                      <dt className="w-28 shrink-0 font-medium text-white">Last error</dt>
                      <dd className="min-w-0 break-words text-amber-200">{watch.last_error}</dd>
                    </div>
                  ) : null}
                </dl>
                <WatchDetections watchId={watch.id} />
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={checkingId === watch.id || watch.status !== 'active'}
                    onClick={async () => {
                      setCheckingId(watch.id)
                      setRowError(null)
                      setRowMessage(null)
                      const result = await checkChannelWatch(watch.id)
                      setCheckingId(null)
                      if (!result.ok) {
                        setRowError(result.error)
                        return
                      }
                      setRowMessage(
                        result.result.created_job_id != null
                          ? `New video found — job #${result.result.created_job_id} created.`
                          : result.result.reason === 'already_seen'
                            ? 'Checked — no new video since the last check.'
                            : `Checked — ${result.result.reason}.`,
                      )
                      void load()
                    }}
                    className="flex items-center gap-1.5 rounded-lg border border-ink-border px-2.5 py-1.5 text-xs text-white hover:bg-ink-panel2 disabled:opacity-50"
                  >
                    <Eye className="h-3.5 w-3.5" aria-hidden />
                    {checkingId === watch.id ? 'Checking…' : 'Check now'}
                  </button>
                  <button
                    type="button"
                    disabled={actingId === watch.id}
                    onClick={async () => {
                      setActingId(watch.id)
                      setRowError(null)
                      const result = await updateChannelWatch(watch.id, {
                        status: watch.status === 'active' ? 'paused' : 'active',
                      })
                      setActingId(null)
                      if (!result.ok) {
                        setRowError(result.error)
                        return
                      }
                      void load()
                    }}
                    className="flex items-center gap-1.5 rounded-lg border border-ink-border px-2.5 py-1.5 text-xs text-white hover:bg-ink-panel2 disabled:opacity-50"
                  >
                    {watch.status === 'active' ? (
                      <><Pause className="h-3.5 w-3.5" aria-hidden /> Pause</>
                    ) : (
                      <><Play className="h-3.5 w-3.5" aria-hidden /> Resume</>
                    )}
                  </button>
                  <button
                    type="button"
                    disabled={actingId === watch.id}
                    onClick={async () => {
                      if (!window.confirm(`Stop watching ${watch.channel_title ?? watch.channel_ref}?`)) return
                      setActingId(watch.id)
                      setRowError(null)
                      const result = await deleteChannelWatch(watch.id)
                      setActingId(null)
                      if (!result.ok) {
                        setRowError(result.error)
                        return
                      }
                      void load()
                    }}
                    className="flex items-center gap-1.5 rounded-lg border border-ink-border px-2.5 py-1.5 text-xs text-red-300 hover:bg-ink-panel2 disabled:opacity-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden /> Delete
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
