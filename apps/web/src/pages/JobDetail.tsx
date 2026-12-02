import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import {
  AlertTriangle,
  ArrowLeft,
  Copy,
  Download,
  Film,
  Link2,
  Loader2,
  Music,
  Play,
  RotateCcw,
  Share2,
  X,
} from 'lucide-react'
import { EmptyState } from '../components/EmptyState'
import { BulkRerenderBar } from '../components/BulkRerenderBar'
import { ClipFavouriteButton, ClipThumbnailPicker } from '../components/ClipActions'
import { ClipPlayerModal } from '../components/ClipPlayerModal'
import { ClipThumbnail } from '../components/ClipThumbnail'
import { JobStatusPill, jobSummary } from '../components/JobStatusPill'
import { QueueInfo } from '../components/QueueInfo'
import { PageHeader } from '../components/PageHeader'
import { ScoreBreakdown } from '../components/ScoreBreakdown'
import { ViralChecklist } from '../components/ViralChecklist'
import { CaptionStylePicker } from '../components/StylePicker'
import { CAPTION_STYLES, getCaptionStyle } from '../lib/captionStyles'
import { formatBytes, formatDuration } from '../lib/format'
import {
  createScheduledPost,
  listScheduledPosts,
  updateScheduledPost,
  type ScheduledPost,
  type ScheduledPostPlatform,
} from '../lib/schedule'
import {
  listConnectedAccounts,
  type ConnectedAccount,
  type PlatformConnection,
} from '../lib/accounts'
import { VIRAL_TONE_CLASS, viralScore } from '../lib/viralScore'
import { useVisibleInterval } from '../lib/useVisibleInterval'
import {
  cancelJob,
  CAPTION_POSITION_LABELS,
  CAPTION_TRANSLATION_LABELS,
  COLOUR_GRADE_LABELS,
  createClipShareLink,
  createClipVariant,
  defaultOstPosition,
  downloadClip,
  downloadClipAudio,
  downloadClipsZip,
  dubbingLanguageLabel,
  getClipRerenders,
  getJob,
  getJobTranscript,
  listClipShareLinks,
  requestTranscriptEdit,
  revokeClipShareLink,
  type ClipShareLink,
  HEADLINE_STYLE_LABELS,
  LAYOUT_LABELS,
  OST_ANIMATION_LABELS,
  OST_LANGUAGE_LABELS,
  OST_POSITION_LABELS,
  requestClipRerender,
  retryJob,
  saveClipPerformance,
  SELECTION_MODE_LABELS,
  SFX_LABELS,
  type CaptionPosition,
  type CaptionTranslation,
  type ClipLayout,
  type ClipRerender,
  type ColourGrade,
  type HeadlineStyle,
  type Job,
  type JobClip,
  type OstAnimation,
  type OstLanguage,
  type Sfx,
  type TranscriptSegment,
  useClipHook,
} from '../lib/jobs'
import { useAuth } from '../state/auth'
import { usePlatform } from '../lib/platform'
import { mapLaravelStatus, useProjects } from '../state/projects'

const POLL_MS = 5000

function formatTime(iso: string | null | undefined): string {
  if (!iso) return '—'
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString()
}

function settingRows(job: Job): Array<[string, string]> {
  const s = job.settings
  if (!s) return []
  const duration =
    s.duration_mode === 'exact'
      ? `Exact ${s.duration_seconds}s`
      : s.duration_min_seconds != null && s.duration_max_seconds != null
        ? `${s.duration_mode === 'minimum' ? 'Min' : s.duration_mode === 'maximum' ? 'Max' : 'Min/Max'} ${s.duration_seconds}s (range ${s.duration_min_seconds}–${s.duration_max_seconds}s)`
        : `${s.duration_mode} ${s.duration_seconds}s`
  const language =
    s.captions_language === 'roman_urdu'
      ? 'Roman Urdu'
      : s.captions_language === 'english'
        ? 'English'
        : s.captions_language === 'hindi'
          ? 'Hindi'
          : 'Auto-detect'
  const rows: Array<[string, string]> = [
    ['Platform', s.platform === 'tiktok' ? 'TikTok' : 'Instagram'],
    ['Aspect ratio', s.aspect_ratio],
    ['Clips requested', String(s.clip_count)],
    [
      'Clip selection',
      SELECTION_MODE_LABELS[
        s.selection_mode === 'fill_any' ? 'fill_any' : 'interesting_only'
      ],
    ],
    ['Duration', duration],
    ['Captions', s.captions_enabled ? `On (${language})` : 'Off'],
    ['Caption style', getCaptionStyle(s.caption_style).name],
    ['On-screen text', s.on_screen_text ? 'On' : 'Off'],
    // Batch 1 enhancements — absent on jobs made before them, where the
    // worker treats them as ON, so absent reads as On here too.
    ['Auto zoom', s.auto_zoom === false ? 'Off' : 'On'],
    ['Face tracking', s.face_tracking === false ? 'Off' : 'On'],
    ['Silence removal', s.silence_removal === false ? 'Off' : 'On'],
    ['Filler removal', s.filler_removal === false ? 'Off' : 'On'],
    // Batch 15 (2026-11-28) — pattern interrupts are always ON
    // (no wizard toggle); loop-perfect is the Step 2 toggle
    // (default OFF). Absent on older jobs means ON / OFF.
    ['Pattern interrupts', s.pattern_interrupts === false ? 'Off' : 'On'],
    ['Loop-perfect clip', s.loop_perfect ? 'On' : 'Off'],
    // Batch 16 (2026-11-28) — caption intelligence, all default ON
    // for new jobs (the backend stores them explicitly). Absent on
    // older jobs means the feature did NOT run on those renders
    // (they predate the batch), so absent shows Off — same as the
    // Loop-perfect row above. (Parent fix: the live check found the
    // old "absent means On" display misstating job 23's render.)
    ['Face-aware captions', s.face_aware_captions ? 'On' : 'Off'],
    ['Speaker colours', s.speaker_colours ? 'On' : 'Off'],
    ['Emotion emphasis', s.emotion_emphasis ? 'On' : 'Off'],
    ['Dynamic headline', s.dynamic_headline ? 'On' : 'Off'],
    ['Scroll-stopper first frame', s.scroll_stopper ? 'On' : 'Off'],
    // Batch 17 (2026-11-28) — quality, all default ON for new
    // jobs (the backend stores them explicitly). Absent on older
    // jobs means the feature did NOT run on those renders (they
    // predate the batch), so absent shows Off — the Batch 16
    // honest pattern, never "absent means On".
    ['Stabilization', s.stabilization ? 'On' : 'Off'],
    ['Denoise + voice cleanup', s.denoise_cleanup ? 'On' : 'Off'],
    ['Speed ramps', s.speed_ramps ? 'On' : 'Off'],
    // Batch 18 (2026-11-28) — manual windows + series. Absent on
    // older jobs means the job auto-selected (the Batch 16 honest
    // pattern: absent shows Off, never a mode that did not run).
    // Windows list in the order picked, as minutes:seconds.
    [
      'Manual windows',
      Array.isArray(s.manual_windows) && s.manual_windows.length > 0
        ? s.manual_windows
            .map((w) => `${formatDuration(w.start)}–${formatDuration(w.end)}`)
            .join(', ')
        : 'Off',
    ],
    [
      'Series',
      typeof s.series_parts === 'number' && s.series_parts >= 2
        ? `${s.series_parts} parts${
            typeof s.series_title === 'string' && s.series_title.trim()
              ? ` — “${s.series_title.trim()}”`
              : ''
          }`
        : 'Off',
    ],
    // AI hook rewrite (List #2 item 8, own batch after Batch 18,
    // 2026-11-29) — Step 2 toggle, default ON for new jobs (the
    // backend stores it explicitly). Absent on older jobs means
    // the feature did NOT run on those renders (they predate the
    // batch), so absent shows Off — the Batch 16 honest pattern.
    ['AI hook rewrite', s.ai_hook_rewrite ? 'On' : 'Off'],
    // Batch 19 (2026-11-29) — prompt moment search (the prompt, or
    // Off when empty = auto-selection) + B-roll toggle (default
    // OFF; the note says whether stock actually landed).
    [
      'Find a moment',
      typeof s.moment_prompt === 'string' && s.moment_prompt.trim() !== ''
        ? `“${s.moment_prompt.trim()}”`
        : 'Off',
    ],
    ['B-roll', s.b_roll ? 'On' : 'Off'],
    // Batch 22 (2026-11-29) — voice features, all default OFF.
    // Absent on older jobs means the feature did NOT run on those
    // renders (they predate the batch), so absent shows Off — the
    // Batch 16 honest pattern, never a mode that did not run.
    // Voiceover_voice null = Gemini default "Kore"; the clone id
    // is the provider voice_id, shown as-is here (the Voice &
    // background card below resolves it to a name when it can).
    [
      'Voiceover',
      s.voiceover
        ? `On${
            typeof s.voiceover_voice === 'string' && s.voiceover_voice.trim()
              ? ` — voice ${s.voiceover_voice.trim()}`
              : ' — default voice'
          }${
            typeof s.voiceover_text === 'string' && s.voiceover_text.trim()
              ? ` — “${s.voiceover_text.trim().slice(0, 80)}${s.voiceover_text.trim().length > 80 ? '…' : ''}”`
              : ' — narrates the hook / title'
          }`
        : 'Off',
    ],
    [
      'Dubbing',
      s.dubbing
        ? `On — ${
            typeof s.dubbing_language === 'string' && s.dubbing_language
              ? dubbingLanguageLabel(s.dubbing_language)
              : 'language not set'
          }`
        : 'Off',
    ],
    [
      'Voice clone',
      typeof s.voice_clone_id === 'string' && s.voice_clone_id.trim()
        ? `On — clone ${s.voice_clone_id.trim()}${
            typeof s.overdub_text === 'string' && s.overdub_text.trim()
              ? ` — “${s.overdub_text.trim().slice(0, 80)}${s.overdub_text.trim().length > 80 ? '…' : ''}”`
              : ''
          }`
        : 'Off',
    ],
    [
      'Background removal',
      s.background_removal
        ? s.background_mode === 'solid'
          ? `On — solid${typeof s.background_color === 'string' && s.background_color ? ` ${s.background_color}` : ''}`
          : 'On — blur'
        : 'Off',
    ],
    // Batch 23 (2026-11-30) — export resolution + AI extras.
    // Absent on older jobs means the feature did NOT run on
    // those renders (they predate the batch), so absent shows
    // Off — the Batch 16 honest pattern. The resolution falls
    // back to the old export_quality tier (720p/1080p) when the
    // new field is absent.
    [
      'Export resolution',
      s.export_resolution === '2160p'
        ? '4K (2160p)'
        : s.export_resolution === '1080p'
          ? '1080p'
          : s.export_resolution === '720p'
            ? '720p'
            : s.export_quality === '1080p'
              ? '1080p'
              : '720p',
    ],
    ['AI upscaling', s.ai_upscale ? 'On' : 'Off'],
    [
      'Faceless video',
      s.faceless
        ? typeof s.faceless_script === 'string' && s.faceless_script.trim()
          ? `On — script “${s.faceless_script.trim().slice(0, 80)}${s.faceless_script.trim().length > 80 ? '…' : ''}”`
          : 'On — narrates the hook / title'
        : 'Off',
    ],
    ['Eye-contact correction', s.eye_contact ? 'On' : 'Off'],
    [
      'Avatar',
      typeof s.avatar_id === 'string' && s.avatar_id.trim()
        ? `On — avatar ${s.avatar_id.trim()}`
        : 'Off',
    ],
    // Batch 2 (2026-11-25) — absent on older jobs means the defaults
    // (bold bar, bottom), which is what the worker renders for them.
    [
      'Headline style',
      HEADLINE_STYLE_LABELS[
        (s.headline_style as HeadlineStyle | undefined) ?? 'bold_bar'
      ] ?? 'Bold bar (top)',
    ],
    // Batch 9 (2026-11-25) — OST position is where the headline
    // sits, independent of the style. Absent on older jobs means
    // the style default, labelled as the default.
    [
      'OST position',
      s.ost_position === 'top' || s.ost_position === 'centre' || s.ost_position === 'bottom'
        ? OST_POSITION_LABELS[s.ost_position]
        : `${OST_POSITION_LABELS[defaultOstPosition((s.headline_style as HeadlineStyle | undefined) ?? 'bold_bar')]} (default for ${HEADLINE_STYLE_LABELS[(s.headline_style as HeadlineStyle | undefined) ?? 'bold_bar']})`,
    ],
    // Batch 9 (2026-11-25) — SFX sting + music bed. Absent SFX
    // means 'none'; a null bed name means no bed was uploaded.
    [
      'Sound effect (SFX)',
      SFX_LABELS[(s.sfx as Sfx | undefined) ?? 'none'] ?? 'None',
    ],
    // Batch 9 (2026-11-25) — colour grade. Absent on older jobs
    // means 'none': no filter, the render pipeline untouched.
    [
      'Colour grade',
      COLOUR_GRADE_LABELS[(s.colour_grade as ColourGrade | undefined) ?? 'none'] ?? 'None (default)',
    ],
    ['Music bed', job.music_bed_name ?? 'No music bed'],
    [
      'Caption position',
      CAPTION_POSITION_LABELS[
        (s.caption_position as CaptionPosition | undefined) ?? 'bottom'
      ] ?? 'Bottom',
    ],
    // Batch 3 (2026-11-25) — absent on older jobs means the defaults
    // (beat sync ON, no translation, the job's own ratio only), which
    // is what the worker renders for them.
    ['Beat sync', s.beat_sync === false ? 'Off' : 'On'],
    [
      'Translate captions',
      CAPTION_TRANSLATION_LABELS[
        (s.caption_translation as CaptionTranslation | undefined) ?? 'none'
      ] ?? 'None (original language)',
    ],
    // Batch 9 (2026-11-25) — OST language. Absent on older jobs means
    // 'source': the headline stays in the video's own language, which
    // is what the worker renders for them. Only the derived headline
    // is translated — never the end card, tag or keyword pop-ups.
    [
      'OST language',
      OST_LANGUAGE_LABELS[
        (s.ost_language as OstLanguage | undefined) ?? 'source'
      ] ?? 'Source language',
    ],
    [
      'Export ratios',
      Array.isArray(s.export_ratios) && s.export_ratios.length > 0
        ? s.export_ratios.join(', ')
        : s.aspect_ratio,
    ],
    // Batch 4 (2026-11-25) — absent on older jobs means OFF (the
    // worker treats a missing key as OFF), which is what this shows.
    ['Logo overlay', s.logo_overlay ? 'On' : 'Off'],
    // Batch 6 (2026-11-25) — absent on older jobs means ON (the
    // worker treats a missing key as ON), which is what this shows.
    ['Caption safe zone', s.caption_safe_zone === false ? 'Off' : 'On'],
    // Batch 7 (2026-11-25) — absent on older jobs means OFF / 'none' /
    // empty (the worker treats a missing key as the default), which
    // is what this shows.
    ['Persistent headline', s.ost_persistent ? 'On' : 'Off'],
    [
      'Headline animation',
      OST_ANIMATION_LABELS[
        (s.ost_animation as OstAnimation | undefined) ?? 'none'
      ] ?? 'None',
    ],
    [
      'Follow end card',
      s.end_card ? (s.end_card_text?.trim() || 'Follow for more') : 'Off',
    ],
    ['Keyword pop-ups', s.keyword_popups ? 'On' : 'Off'],
    ['Lower-third tag', s.lower_third_text?.trim() || 'Off'],
    ['Progress bar', s.progress_bar ? 'On' : 'Off'],
    ['Job type', s.job_type === 'campaign' ? 'For a campaign' : 'For myself'],
    // Batch 9 (2026-11-25) — the old split-vs-centre-crop ternary
    // lied about blur_fill (and every other layout): use the label
    // for the stored layout, whatever it is.
    [
      'Layout',
      LAYOUT_LABELS[(s.layout as ClipLayout | undefined) ?? 'center_crop'] ?? 'Centre crop',
    ],
    ['Content type', s.content_type],
    ['Quality', s.quality === 'draft' ? 'Draft preview' : s.quality === 'high' ? 'High quality' : 'Standard'],
  ]
  if (s.job_type === 'campaign') {
    const brief = s.campaign_brief ?? s.campaign_requirements
    if (brief) rows.push(['Campaign brief', brief])
    if (s.campaign_caption) {
      rows.push([
        s.campaign_caption_required === false ? 'Post caption (Optional)' : 'Post caption (Required)',
        s.campaign_caption,
      ])
    }
    if (s.campaign_hashtags) {
      rows.push([
        s.campaign_hashtags_required === false ? 'Hashtags (Optional)' : 'Hashtags (Required)',
        s.campaign_hashtags,
      ])
    }
    if (s.campaign_ost) {
      rows.push([
        s.campaign_ost_required === false ? 'On-screen text (Optional)' : 'On-screen text (Required)',
        s.campaign_ost,
      ])
    }
    if (s.ost_hint) rows.push(['OST hint', s.ost_hint])
  }
  if (s.notes) {
    rows.push(['Notes for Muse', s.notes])
  }
  return rows
}

/**
 * Re-render control for one clip: pick a different caption style and
 * queue a re-render. The worker re-renders the SAME window and replaces
 * the file in place; this polls the re-render status while it is
 * queued/processing and refreshes the job when it lands, so the new
 * style and file show without a manual reload.
 */
function ClipRerenderControl({
  clip,
  onRerendered,
}: {
  clip: JobClip
  onRerendered: () => void
}) {
  const otherStyles = CAPTION_STYLES.filter((s) => s.id !== (clip.caption_style ?? ''))
  const [style, setStyle] = useState<string>(otherStyles[0]?.id ?? 'punchy')
  const [pickerOpen, setPickerOpen] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [latest, setLatest] = useState<ClipRerender | null>(null)
  const prevStatusRef = useRef<string | null>(null)

  // Escape closes the style picker (same pattern as ClipPlayerModal).
  useEffect(() => {
    if (!pickerOpen) return undefined
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPickerOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [pickerOpen])

  // Keep the picker on a valid style when the clip changes (new file landed).
  useEffect(() => {
    const next = CAPTION_STYLES.filter((s) => s.id !== (clip.caption_style ?? ''))[0]?.id
    if (next) setStyle(next)
  }, [clip.caption_style])

  const refresh = useCallback(async () => {
    const list = await getClipRerenders(clip.id)
    const first = list[0] ?? null
    const prev = prevStatusRef.current
    setLatest(first)
    prevStatusRef.current = first?.status ?? null
    // A re-render that just finished changes the clip file + style.
    if (
      first &&
      (first.status === 'ready' || first.status === 'failed') &&
      (prev === 'queued' || prev === 'processing')
    ) {
      onRerendered()
    }
  }, [clip.id, onRerendered])

  useEffect(() => {
    void refresh()
  }, [refresh, latest?.status])

  // Poll only while a re-render is in flight — and only while the
  // tab is visible (see useVisibleInterval).
  useVisibleInterval(
    () => void refresh(),
    5000,
    !latest || latest.status === 'queued' || latest.status === 'processing',
  )

  const submit = async () => {
    setSubmitting(true)
    setError(null)
    const result = await requestClipRerender(clip.id, style)
    setSubmitting(false)
    if (!result.ok) {
      setError(result.error)
      return
    }
    prevStatusRef.current = null
    setLatest(result.rerender)
  }

  const inFlight = latest?.status === 'queued' || latest?.status === 'processing'

  return (
    <div className="mt-3 w-full rounded-xl border border-ink-border bg-ink-panel px-3 py-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium text-white">
          Captions: {getCaptionStyle(clip.caption_style).name}
        </span>
        <button
          type="button"
          onClick={() => setPickerOpen(true)}
          disabled={submitting || inFlight}
          aria-label="Choose a caption style for re-render"
          className="rounded-lg border border-ink-border bg-ink-panel2 px-2 py-1.5 text-xs text-white disabled:cursor-not-allowed disabled:opacity-50"
        >
          Choose a style: {getCaptionStyle(style).name}
        </button>
        <button
          type="button"
          onClick={() => void submit()}
          disabled={submitting || inFlight}
          className="flex items-center gap-1.5 rounded-lg btn-aurora px-3 py-1.5 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
        >
          {submitting ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <RotateCcw className="h-3.5 w-3.5" />
          )}
          {inFlight ? 'Re-rendering…' : 'Re-render with this style'}
        </button>
      </div>
      {pickerOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Choose a caption style for re-render"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
          onClick={() => setPickerOpen(false)}
        >
          <div
            className="max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-ink-border bg-ink-panel p-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="font-semibold text-white">Re-render with a new style</p>
                <p className="mt-0.5 text-xs text-[var(--color-text-muted)]">
                  The clip is re-rendered with the same window and replaces
                  the file in place. The current style cannot be picked —
                  re-rendering to the same style would change nothing.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPickerOpen(false)}
                aria-label="Close style picker"
                className="shrink-0 rounded-lg p-1.5 text-white hover:bg-ink-panel2"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="mt-4">
              <CaptionStylePicker
                value={style}
                onChange={setStyle}
                currentId={clip.caption_style ?? undefined}
              />
            </div>
            <div className="mt-4 flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setPickerOpen(false)
                  void submit()
                }}
                disabled={submitting || inFlight}
                className="flex flex-1 items-center justify-center gap-2 rounded-xl btn-aurora px-4 py-2.5 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
              >
                <RotateCcw className="h-4 w-4" />
                Re-render with {getCaptionStyle(style).name}
              </button>
              <button
                type="button"
                onClick={() => setPickerOpen(false)}
                className="rounded-xl border border-ink-border px-4 py-2.5 text-sm font-medium text-white hover:bg-ink-panel2"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {latest ? (
        <p className="mt-1.5 text-xs text-[var(--color-text-muted)]">
          {latest.status === 'ready'
            ? `Re-rendered with ${getCaptionStyle(latest.caption_style).name} — the file above is the new version.`
            : latest.status === 'failed'
              ? `Re-render failed${latest.error_message ? `: ${latest.error_message}` : '.'}`
              : `Re-render ${latest.status} with ${getCaptionStyle(latest.caption_style).name}…`}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="mt-1.5 text-xs text-red-300">
          {error}
        </p>
      ) : null}
    </div>
  )
}

/**
 * Batch 9: create an A/B variant of one clip — a different caption
 * style and/or headline style. The worker renders the SAME window
 * and uploads a NEW clip (Variant B) instead of replacing this file;
 * this polls the clip's re-render history until the variant row
 * lands, then refreshes the job so Variant B appears next to this
 * clip. A variant identical to the original is rejected by the
 * server with an honest message.
 */
function ClipVariantControl({
  clip,
  onVariantReady,
}: {
  clip: JobClip
  onVariantReady: () => void
}) {
  const [style, setStyle] = useState<string>('neon')
  const [headline, setHeadline] = useState<string>('same')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [latest, setLatest] = useState<ClipRerender | null>(null)
  const prevStatusRef = useRef<string | null>(null)

  const refresh = useCallback(async () => {
    const list = await getClipRerenders(clip.id)
    const variant = list.find((r) => r.is_variant) ?? null
    const prev = prevStatusRef.current
    setLatest(variant)
    prevStatusRef.current = variant?.status ?? null
    if (
      variant &&
      (variant.status === 'ready' || variant.status === 'failed') &&
      (prev === 'queued' || prev === 'processing')
    ) {
      onVariantReady()
    }
  }, [clip.id, onVariantReady])

  useEffect(() => {
    void refresh()
  }, [refresh, latest?.status])

  // Poll only while a variant is in flight — and only while the
  // tab is visible (see useVisibleInterval).
  useVisibleInterval(
    () => void refresh(),
    5000,
    !latest || latest.status === 'queued' || latest.status === 'processing',
  )

  const submit = async () => {
    setSubmitting(true)
    setError(null)
    const result = await createClipVariant(
      clip.id,
      style,
      headline === 'same' ? null : headline,
    )
    setSubmitting(false)
    if (!result.ok) {
      setError(result.error)
      return
    }
    prevStatusRef.current = null
    setLatest(result.rerender)
  }

  const inFlight = latest?.status === 'queued' || latest?.status === 'processing'

  return (
    <div className="mt-3 w-full rounded-xl border border-ink-border bg-ink-panel px-3 py-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium text-white">Create Variant B</span>
        <label className="flex items-center gap-1.5 text-xs text-[var(--color-text-muted)]">
          Captions
          <select
            value={style}
            onChange={(e) => setStyle(e.target.value)}
            disabled={submitting || inFlight}
            aria-label="Caption style for the variant"
            className="rounded-lg border border-ink-border bg-ink-panel2 px-2 py-1.5 text-xs text-white disabled:cursor-not-allowed disabled:opacity-50"
          >
            {CAPTION_STYLES.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-1.5 text-xs text-[var(--color-text-muted)]">
          Headline
          <select
            value={headline}
            onChange={(e) => setHeadline(e.target.value)}
            disabled={submitting || inFlight}
            aria-label="Headline style for the variant (optional)"
            className="rounded-lg border border-ink-border bg-ink-panel2 px-2 py-1.5 text-xs text-white disabled:cursor-not-allowed disabled:opacity-50"
          >
            <option value="same">Same as original</option>
            {(Object.keys(HEADLINE_STYLE_LABELS) as HeadlineStyle[]).map((h) => (
              <option key={h} value={h}>
                {HEADLINE_STYLE_LABELS[h]}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          onClick={() => void submit()}
          disabled={submitting || inFlight}
          className="flex items-center gap-1.5 rounded-lg btn-aurora px-3 py-1.5 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
        >
          {submitting ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <RotateCcw className="h-3.5 w-3.5" />
          )}
          {inFlight ? 'Rendering variant…' : 'Create variant'}
        </button>
      </div>
      {latest ? (
        <p className="mt-1.5 text-xs text-[var(--color-text-muted)]">
          {latest.status === 'ready'
            ? `Variant B ready with ${getCaptionStyle(latest.caption_style).name} — it appears next to this clip.`
            : latest.status === 'failed'
              ? `Variant failed${latest.error_message ? `: ${latest.error_message}` : '.'}`
              : `Variant ${latest.status} with ${getCaptionStyle(latest.caption_style).name}…`}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="mt-1.5 text-xs text-red-300">
          {error}
        </p>
      ) : null}
    </div>
  )
}

/**
 * Copy-to-clipboard button with a brief "Copied" state. Falls back to
 * a hidden textarea when the Clipboard API is unavailable.
 */
function CopyButton({
  text,
  label,
  className,
}: {
  text: string
  label: string
  className?: string
}) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      const ta = document.createElement('textarea')
      ta.value = text
      document.body.appendChild(ta)
      ta.select()
      try {
        document.execCommand('copy')
      } catch {
        // Clipboard unavailable — the text is still visible to copy by hand.
      }
      ta.remove()
    }
    setCopied(true)
    window.setTimeout(() => setCopied(false), 2000)
  }
  return (
    <button
      type="button"
      onClick={() => void copy()}
      className={
        className ??
        'flex shrink-0 items-center gap-1.5 rounded-lg border border-ink-border px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-ink-panel2'
      }
    >
      <Copy className="h-3.5 w-3.5" />
      {copied ? 'Copied' : label}
    </button>
  )
}




/**
 * Batch 12: one clip's attached post caption — the title, caption
 * and hashtags to post with the clip, with Copy buttons. Labelled
 * "Campaign required" when the caption came from the campaign's
 * Required field, "Campaign example" (Batch 14) when it is one of
 * the brief's example caption lines, "Auto-generated" when the
 * worker derived it from the clip's own transcript. Renders nothing
 * when the clip has no caption data at all (clips rendered before
 * this batch, or silent clips with no required caption).
 */
function PostCaptionCard({ clip }: { clip: JobClip }) {
  const title = clip.title_suggestion ?? clip.title
  const hashtags = Array.isArray(clip.hashtags) ? clip.hashtags : []
  const caption = clip.post_caption ?? ''
  if (!clip.title_suggestion && caption === '' && hashtags.length === 0) return null
  const required = clip.caption_source === 'required'
  const example = clip.caption_source === 'example'
  const allText = [title, caption, hashtags.join(' ')]
    .filter((p) => p !== '')
    .join('\n')
  return (
    <div className="w-full rounded-xl border border-ink-border bg-ink-panel p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-white">Post caption</h3>
        <span
          className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
            required
              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
              : example
                ? 'border-sky-500/40 bg-sky-500/10 text-sky-300'
                : 'border-ink-border bg-ink-panel2 text-[var(--color-text-muted)]'
          }`}
        >
          {required ? 'Campaign required' : example ? 'Campaign example' : 'Auto-generated'}
        </span>
      </div>
      <p className="mt-3 min-w-0 break-words text-sm font-medium text-white">{title}</p>
      {caption !== '' ? (
        <div className="mt-2 flex items-start justify-between gap-3">
          <p className="min-w-0 flex-1 break-words text-sm text-white/90">{caption}</p>
          <CopyButton text={caption} label="Copy caption" />
        </div>
      ) : null}
      {hashtags.length > 0 ? (
        <div className="mt-2 flex items-start justify-between gap-3">
          <p className="min-w-0 flex-1 break-words text-sm text-brand-light">
            {hashtags.join(' ')}
          </p>
          <CopyButton text={hashtags.join(' ')} label="Copy hashtags" />
        </div>
      ) : null}
      {clip.ost_burned_text ? (
        <p className="mt-2 text-xs text-[var(--color-text-muted)]">
          On-screen text burned: <span className="font-medium text-white">{clip.ost_burned_text}</span>
        </p>
      ) : null}
      <div className="mt-3 flex justify-end">
        <CopyButton text={allText} label="Copy all" />
      </div>
    </div>
  )
}

/**
 * AI hook rewrite (List #2 item 8, own batch after Batch 18):
 * one clip's Gemini-written hook + description, shown next to
 * the clip's OWN original opening line so the user can compare
 * the rewrite with what was actually said. When the rewrite fell
 * back, the honest reason is shown instead. Renders nothing for
 * clips rendered before this batch, or with the toggle off.
 */
function AiHookCard({ clip }: { clip: JobClip }) {
  const hasRewrite = clip.ai_hook != null || clip.ai_description != null
  const fallback = clip.ai_fallback_reason ?? null
  if (!hasRewrite && !fallback) return null
  return (
    <div className="w-full rounded-xl border border-ink-border bg-ink-panel p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-white">AI hook rewrite</h3>
        {clip.ai_model ? (
          <span className="rounded-full border border-violet-500/40 bg-violet-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-violet-300">
            {clip.ai_model}
          </span>
        ) : null}
      </div>
      {hasRewrite ? (
        <>
          {clip.ai_hook ? (
            <div className="mt-3 flex items-start justify-between gap-3">
              <p className="min-w-0 flex-1 break-words text-sm font-medium text-white">
                “{clip.ai_hook}”
              </p>
              <CopyButton text={clip.ai_hook} label="Copy AI hook" />
            </div>
          ) : null}
          {clip.ai_description ? (
            <div className="mt-2 flex items-start justify-between gap-3">
              <p className="min-w-0 flex-1 break-words text-sm text-white/90">{clip.ai_description}</p>
              <CopyButton text={clip.ai_description} label="Copy AI description" />
            </div>
          ) : null}
          {clip.ai_original_opening ? (
            <p className="mt-2 text-xs text-[var(--color-text-muted)]">
              Original opening line:{' '}
              <span className="font-medium text-white">{clip.ai_original_opening}</span>
            </p>
          ) : null}
        </>
      ) : null}
      {fallback ? (
        <p className="mt-2 text-xs text-[var(--color-text-muted)]">
          AI hook rewrite skipped: <span className="font-medium text-white">{fallback}</span> — used standard text.
        </p>
      ) : null}
    </div>
  )
}

/**
 * Batch 25 (2026-12-01): hook variants — up to 3 distinct hooks
 * derived from this clip's own spoken words. The client picks the
 * best one and the clip re-renders with it burned as the on-screen
 * headline (through the existing clip_rerenders machinery — the
 * re-render control above shows the in-flight state, and this card
 * polls the queued re-render until it lands). The variant that
 * matches the text actually burned on the clip is marked Current.
 * Renders nothing for clips without variants (campaign clips,
 * thin/silent clips, clips rendered before this batch).
 */
function HookVariantsCard({ clip, onRerendered }: { clip: JobClip; onRerendered: () => void }) {
  const variants = clip.hook_variants ?? []
  const [usingIndex, setUsingIndex] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [rerenderId, setRerenderId] = useState<number | null>(null)

  const refresh = useCallback(async () => {
    if (rerenderId == null) return
    const list = await getClipRerenders(clip.id)
    const row = list.find((r) => r.id === rerenderId) ?? null
    if (!row) return
    if (row.status === 'ready' || row.status === 'failed') {
      setRerenderId(null)
      setUsingIndex(null)
      onRerendered()
    }
  }, [rerenderId, clip.id, onRerendered])

  useVisibleInterval(() => void refresh(), 5000, rerenderId != null)
  useEffect(() => {
    if (rerenderId != null) void refresh()
  }, [refresh, rerenderId])

  if (variants.length === 0) return null
  const current = (clip.ost_burned_text ?? '').trim().toLowerCase()

  return (
    <div className="w-full rounded-xl border border-ink-border bg-ink-panel p-4">
      <h3 className="text-sm font-semibold text-white">Hook variants</h3>
      <p className="mt-1 text-xs text-[var(--color-text-muted)]">
        3 hooks from this clip&apos;s own words — pick the best one and the clip re-renders with it as the on-screen headline.
      </p>
      <ul className="mt-3 space-y-2">
        {variants.map((variant, i) => {
          const isCurrent = current !== '' && variant.trim().toLowerCase() === current
          const inFlight = usingIndex === i && rerenderId != null
          return (
            <li key={i} className="flex items-center gap-3 rounded-xl border border-ink-border bg-ink-panel2 px-3 py-2">
              <span className="min-w-0 flex-1 break-words text-sm text-white">“{variant}”</span>
              {isCurrent ? (
                <span className="shrink-0 rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-semibold text-emerald-300">
                  Current
                </span>
              ) : (
                <button
                  type="button"
                  disabled={usingIndex != null}
                  onClick={async () => {
                    setUsingIndex(i)
                    setError(null)
                    const result = await useClipHook(clip.id, i)
                    if (!result.ok) {
                      setError(result.error)
                      setUsingIndex(null)
                      return
                    }
                    setRerenderId(result.rerender_id)
                  }}
                  className="shrink-0 rounded-lg border border-ink-border px-2 py-1 text-xs text-white hover:bg-ink-panel disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {inFlight ? 'Re-rendering…' : 'Use this hook'}
                </button>
              )}
            </li>
          )
        })}
      </ul>
      {error ? (
        <p className="mt-2 rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-200">{error}</p>
      ) : null}
    </div>
  )
}

/**
 * Batch 24: shareable clip link — signed, expiring, revocable.
 * Anyone with the link can watch or download this ONE clip, no
 * sign-in. The full URL is returned only at creation, so it is
 * shown once with a Copy button; the list shows expiry + Revoke
 * only. A link whose file was wiped by a redeploy cannot be
 * created (the server says so honestly).
 */
function ClipShareControl({ clip }: { clip: JobClip }) {
  const [links, setLinks] = useState<ClipShareLink[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [expiryDays, setExpiryDays] = useState(7)
  const [newUrl, setNewUrl] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [revokingId, setRevokingId] = useState<number | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    const result = await listClipShareLinks(clip.id)
    setLoading(false)
    if (result.ok) setLinks(result.links)
    else setError(result.error)
  }, [clip.id])

  useEffect(() => {
    if (clip.status === 'ready') void load()
  }, [clip.status, load])

  if (clip.status !== 'ready') return null

  const activeLinks = (links ?? []).filter(
    (l) => l.revoked_at === null && new Date(l.expires_at).getTime() > Date.now(),
  )

  async function create() {
    setCreating(true)
    setError(null)
    setCopied(false)
    const result = await createClipShareLink(clip.id, expiryDays)
    setCreating(false)
    if (!result.ok) {
      setError(result.error)
      return
    }
    setNewUrl(result.link.url ?? null)
    setLinks((prev) => [result.link, ...(prev ?? [])])
  }

  async function copy() {
    if (!newUrl) return
    try {
      await navigator.clipboard.writeText(newUrl)
      setCopied(true)
    } catch {
      setError('Could not copy — select the link and copy it by hand.')
    }
  }

  async function revoke(linkId: number) {
    setRevokingId(linkId)
    setError(null)
    const result = await revokeClipShareLink(clip.id, linkId)
    setRevokingId(null)
    if (!result.ok) {
      setError(result.error)
      return
    }
    setLinks((prev) => (prev ?? []).map((l) => (l.id === linkId ? result.link : l)))
    setNewUrl(null)
  }

  return (
    <div className="w-full rounded-xl border border-ink-border bg-ink-panel p-4">
      <div className="flex flex-wrap items-center gap-2">
        <Share2 className="h-4 w-4 text-[var(--color-text-muted)]" />
        <h3 className="text-sm font-semibold text-white">Share</h3>
        <span className="text-xs text-[var(--color-text-muted)]">
          Anyone with the link can watch or download this clip — no sign-in. Links expire and can be revoked.
        </span>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2 text-sm text-white">
          Expires in
          <select
            value={expiryDays}
            onChange={(e) => setExpiryDays(Number(e.target.value))}
            className="rounded-xl border border-ink-border bg-ink-panel2 px-3 py-2 text-sm text-white focus:border-brand focus:outline-none"
          >
            <option value={1}>1 day</option>
            <option value={7}>7 days</option>
            <option value={30}>30 days</option>
          </select>
        </label>
        <button
          type="button"
          onClick={() => void create()}
          disabled={creating}
          className="flex items-center gap-2 rounded-xl border border-ink-border px-4 py-2 text-sm font-semibold text-white hover:bg-ink-panel2 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Link2 className="h-4 w-4" />
          {creating ? 'Creating…' : 'Create share link'}
        </button>
      </div>
      {newUrl ? (
        <div className="mt-3">
          <p className="text-xs font-medium text-amber-300">
            Copy it now — this link is shown once and cannot be recovered.
          </p>
          <div className="mt-2 flex items-center gap-2">
            <input
              type="text"
              readOnly
              value={newUrl}
              onFocus={(e) => e.target.select()}
              className="min-w-0 flex-1 rounded-xl border border-ink-border bg-ink-panel2 px-3 py-2 text-xs text-white focus:border-brand focus:outline-none"
            />
            <button
              type="button"
              onClick={() => void copy()}
              className="flex shrink-0 items-center gap-2 rounded-xl btn-aurora px-4 py-2 text-sm font-semibold text-white"
            >
              <Copy className="h-4 w-4" />
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
        </div>
      ) : null}
      {loading ? (
        <p className="mt-3 text-xs text-[var(--color-text-muted)]">Loading share links…</p>
      ) : activeLinks.length > 0 ? (
        <ul className="mt-3 space-y-2">
          {activeLinks.map((link) => (
            <li key={link.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-ink-border/60 bg-ink-panel2 px-3 py-2 text-xs">
              <span className="text-white">
                Expires {new Date(link.expires_at).toLocaleString()}
              </span>
              <button
                type="button"
                onClick={() => void revoke(link.id)}
                disabled={revokingId === link.id}
                className="rounded-lg border border-ink-border px-3 py-1.5 text-xs font-semibold text-white hover:bg-ink-panel2 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {revokingId === link.id ? 'Revoking…' : 'Revoke'}
              </button>
            </li>
          ))}
        </ul>
      ) : links !== null ? (
        <p className="mt-3 text-xs text-[var(--color-text-muted)]">No active share links for this clip.</p>
      ) : null}
      {error ? <p className="mt-3 text-xs font-medium text-red-300">{error}</p> : null}
    </div>
  )
}

/**
 * Batch 19: transcript editor (text-based editing). The clip's words
 * from the job's Whisper transcript render as clickable chips — tap
 * a word to delete it (tap again to keep it). Saving queues a
 * re-render of the SAME window minus the deleted spans (the clip
 * gets shorter by exactly the deleted seconds). The original
 * transcript stays visible: deleted words strike through in the
 * preview, and words already cut by an earlier edit stay struck
 * through and disabled. When the job has no transcript, the editor
 * shows an honest empty state instead of fake text.
 */
function TranscriptEditor({
  clip,
  segments,
  loaded,
  onEdited,
}: {
  clip: JobClip
  segments: TranscriptSegment[] | null
  loaded: boolean
  onEdited: () => void
}) {
  const [open, setOpen] = useState(false)
  const [deleted, setDeleted] = useState<ReadonlySet<number>>(new Set())
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [appliedCuts, setAppliedCuts] = useState<[number, number][]>([])
  const [appliedLoaded, setAppliedLoaded] = useState(false)

  const start = clip.start_seconds ?? 0
  const end = clip.end_seconds ?? 0
  // The clip's words, in order, from the job transcript (word timings
  // are what the cuts are built from — a segment without words cannot
  // be edited word by word).
  const words = useMemo(() => {
    if (!segments) return []
    const out: { start: number; end: number; word: string }[] = []
    for (const seg of segments) {
      for (const w of seg.words ?? []) {
        if (w.end > start + 0.05 && w.start < end - 0.05) {
          out.push({ start: Math.max(w.start, start), end: Math.min(w.end, end), word: w.word })
        }
      }
    }
    return out.sort((a, b) => a.start - b.start)
  }, [segments, start, end])

  // Load the clip's re-render history when the editor opens, so words
  // already cut by an earlier edit show struck through.
  useEffect(() => {
    if (!open || appliedLoaded) return
    let cancelled = false
    void getClipRerenders(clip.id).then((rows) => {
      if (cancelled) return
      const latest = rows.find((r) => Array.isArray(r.transcript_cuts) && r.transcript_cuts.length > 0)
      setAppliedCuts(latest?.transcript_cuts ?? [])
      setAppliedLoaded(true)
    })
    return () => {
      cancelled = true
    }
  }, [open, appliedLoaded, clip.id])

  const isAppliedCut = (wStart: number, wEnd: number) =>
    appliedCuts.some(([s, e]) => wStart >= s - 0.05 && wEnd <= e + 0.05)

  const toggleWord = (i: number) => {
    if (isAppliedCut(words[i].start, words[i].end)) return
    setDeleted((current) => {
      const next = new Set(current)
      if (next.has(i)) next.delete(i)
      else next.add(i)
      return next
    })
    setSaved(false)
    setSaveError(null)
  }

  // Contiguous deleted runs become the cut spans (each padded to the
  // 0.1s minimum the API requires, clamped inside the clip window).
  const cuts: [number, number][] = useMemo(() => {
    const spans: [number, number][] = []
    let run: [number, number] | null = null
    words.forEach((w, i) => {
      if (!deleted.has(i)) return
      if (run && w.start <= run[1] + 0.05) {
        run[1] = Math.max(run[1], w.end)
      } else {
        if (run) spans.push(run)
        run = [w.start, w.end]
      }
    })
    if (run) spans.push(run)
    return spans.map(([s, e]) => {
      if (e - s >= 0.1) return [s, e] as [number, number]
      const mid = (s + e) / 2
      return [
        Math.max(start, mid - 0.05),
        Math.min(end, mid + 0.05),
      ] as [number, number]
    })
  }, [words, deleted, start, end])

  const editedText = words
    .filter((_, i) => !deleted.has(i) && !isAppliedCut(words[i].start, words[i].end))
    .map((w) => w.word)
    .join(' ')

  const saveEdit = async () => {
    if (cuts.length === 0 || saving) return
    setSaving(true)
    setSaveError(null)
    const result = await requestTranscriptEdit(clip.id, cuts, editedText)
    setSaving(false)
    if (!result.ok) {
      setSaveError(result.error)
      return
    }
    setSaved(true)
    setDeleted(new Set())
    setAppliedCuts(cuts)
    onEdited()
  }

  return (
    <div className="w-full rounded-xl border border-ink-border bg-ink-panel p-4">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center justify-between gap-2 text-left"
        aria-expanded={open}
      >
        <h3 className="text-sm font-semibold text-white">Edit transcript</h3>
        <span className="text-xs text-[var(--color-text-muted)]">{open ? 'Hide' : 'Edit'}</span>
      </button>
      {open ? (
        <div className="mt-3">
          {!loaded ? (
            <p className="text-xs text-[var(--color-text-muted)]">Loading the transcript…</p>
          ) : !segments || segments.length === 0 ? (
            <p className="text-xs text-[var(--color-text-muted)]">
              No transcript saved for this job — transcript editing needs a transcript, which is
              saved for jobs created after this update.
            </p>
          ) : words.length === 0 ? (
            <p className="text-xs text-[var(--color-text-muted)]">
              This clip has no transcribed words in the job transcript — nothing to edit here.
            </p>
          ) : (
            <>
              <p className="text-xs text-[var(--color-text-muted)]">
                Tap words to delete them — the clip re-renders without those parts. Struck-through
                words were already cut by an earlier edit.
              </p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {words.map((w, i) => {
                  const cut = deleted.has(i)
                  const applied = isAppliedCut(w.start, w.end)
                  return (
                    <button
                      key={`${w.start}-${i}`}
                      type="button"
                      disabled={applied}
                      onClick={() => toggleWord(i)}
                      aria-pressed={cut}
                      title={`${formatDuration(w.start)}–${formatDuration(w.end)}`}
                      className={
                        applied
                          ? 'cursor-not-allowed rounded-md border border-ink-border bg-ink-panel2 px-2 py-1 text-xs text-[var(--color-text-muted)] line-through opacity-60'
                          : cut
                            ? 'rounded-md border border-red-500/50 bg-red-500/15 px-2 py-1 text-xs text-red-200 line-through'
                            : 'rounded-md border border-ink-border bg-ink-panel2 px-2 py-1 text-xs text-white hover:border-brand'
                      }
                    >
                      {w.word}
                    </button>
                  )
                })}
              </div>
              {cuts.length > 0 ? (
                <p className="mt-3 text-xs text-white">
                  Edited transcript:{' '}
                  <span className="text-[var(--color-text-muted)]">{editedText || '(everything deleted — keep at least 20% of the clip)'}</span>
                </p>
              ) : null}
              {saveError ? (
                <p role="alert" className="mt-2 text-xs text-red-300">{saveError}</p>
              ) : null}
              {saved ? (
                <p className="mt-2 text-xs text-emerald-300">
                  Edit queued — the clip is re-rendering without the deleted words. It replaces the
                  file when it is ready.
                </p>
              ) : null}
              <button
                type="button"
                onClick={() => void saveEdit()}
                disabled={cuts.length === 0 || saving || editedText.trim() === ''}
                className="mt-3 rounded-xl border border-ink-border bg-ink-panel2 px-4 py-2 text-sm font-semibold text-white hover:bg-ink-border disabled:cursor-not-allowed disabled:opacity-50"
              >
                {saving ? 'Saving edit…' : 'Save edit & re-render'}
              </button>
            </>
          )}
        </div>
      ) : null}
    </div>
  )
}

/**
 * Batch 15: hook score badge (0–100, measured from the clip's first
 * 3 seconds — an estimate, never a promise of virality) + the
 * Loop-ready chip when the end was matched to the start frame.
 * Nothing renders for clips made before Batch 15.
 */
function hookBand(score: number): { label: string; className: string } {
  if (score >= 75) {
    return { label: 'Strong', className: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300' }
  }
  if (score >= 50) {
    return { label: 'OK', className: 'border-amber-500/40 bg-amber-500/10 text-amber-300' }
  }
  return { label: 'Weak', className: 'border-red-500/40 bg-red-500/10 text-red-300' }
}

function HookBadge({ clip }: { clip: JobClip }) {
  if (clip.hook_score == null) return null
  const band = hookBand(clip.hook_score)
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${band.className}`}>
        Hook {clip.hook_score}/100 · {band.label}
      </span>
      {clip.loop_ready ? (
        <span className="rounded-full border border-cyan-500/40 bg-cyan-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-cyan-300">
          Loop-ready
        </span>
      ) : null}
      <span className="text-[11px] text-[var(--color-text-muted)]">
        estimate — measured from the clip&apos;s first 3 seconds
      </span>
      {clip.hook_reason ? (
        <span className="w-full text-xs text-[var(--color-text-muted)]">{clip.hook_reason}</span>
      ) : null}
    </div>
  )
}

/**
 * Batch 23: gaze (eye-contact) score for one clip — 0–100 with a
 * plain label, or "not measured" when the worker did not measure
 * it. The number is never invented: null renders as not measured,
 * and clips made before this batch have no score at all.
 */
function GazeScore({ clip }: { clip: JobClip }) {
  return (
    <p className="mt-1 text-xs text-[var(--color-text-muted)]">
      Gaze score:{' '}
      {clip.gaze_score == null ? (
        <span className="font-medium text-white">not measured</span>
      ) : (
        <span className="font-medium text-white">{clip.gaze_score}/100</span>
      )}
    </p>
  )
}

/** Start seconds of every attention dip: score below 40 for 2+
 * consecutive seconds (max 3 listed). */
function retentionDropoffs(curve: number[]): number[] {
  const starts: number[] = []
  let run = 0
  for (let i = 0; i < curve.length; i++) {
    if (curve[i] < 40) {
      run += 1
      if (run === 2) starts.push(i - 1)
    } else {
      run = 0
    }
  }
  return starts.slice(0, 3)
}

/**
 * Batch 15: retention curve sparkline (plain SVG, no new
 * dependency) + drop-off list. Per-second scores are estimates
 * from speech, audio energy and visual change — labelled as such.
 * Nothing renders for clips made before Batch 15.
 */
function RetentionSparkline({ curve }: { curve: number[] | null | undefined }) {
  if (!Array.isArray(curve) || curve.length === 0) return null
  const width = 240
  const height = 36
  const points = curve
    .map((v, i) => {
      const x = curve.length === 1 ? 0 : (i / (curve.length - 1)) * width
      const y = height - (Math.min(100, Math.max(0, v)) / 100) * height
      return `${x.toFixed(1)},${y.toFixed(1)}`
    })
    .join(' ')
  const dropoffs = retentionDropoffs(curve)
  return (
    <div className="mt-2">
      <p className="text-xs font-medium text-white">Retention (estimated)</p>
      <svg
        width="100%"
        viewBox={`0 0 ${width} ${height}`}
        className="mt-1 block max-w-[240px]"
        role="img"
        aria-label="Estimated retention curve, one score per second"
      >
        <polyline points={points} fill="none" stroke="#34d399" strokeWidth="2" />
      </svg>
      {dropoffs.length > 0 ? (
        <ul className="mt-1 space-y-0.5">
          {dropoffs.map((s) => (
            <li key={s} className="text-xs text-[var(--color-text-muted)]">
              {formatDuration(s)} — attention dip
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}

/**
 * Batch 15: posted results — the user's own real numbers for this
 * clip, entered after posting. Every Save posts a new row; the
 * latest row is the current one. Empty state is honest: no numbers
 * are shown until the user types them in.
 */
function PostedResultsForm({ clip, onSaved }: { clip: JobClip; onSaved: () => void }) {
  const saved = clip.performance ?? null
  const [editing, setEditing] = useState(false)
  const [platform, setPlatform] = useState<'tiktok' | 'instagram'>('tiktok')
  const [views, setViews] = useState('')
  const [likes, setLikes] = useState('')
  const [comments, setComments] = useState('')
  const [shares, setShares] = useState('')
  const [postedAt, setPostedAt] = useState('')
  const [notes, setNotes] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const startEdit = () => {
    setPlatform(saved?.platform ?? 'tiktok')
    setViews(saved ? String(saved.views) : '')
    setLikes(saved ? String(saved.likes) : '')
    setComments(saved ? String(saved.comments) : '')
    setShares(saved ? String(saved.shares) : '')
    setPostedAt(saved?.posted_at ?? '')
    setNotes(saved?.notes ?? '')
    setError(null)
    setEditing(true)
  }

  const count = (v: string): number | null => {
    if (v.trim() === '') return 0
    if (!/^\d+$/.test(v.trim())) return null
    return Number(v.trim())
  }

  const save = async () => {
    const parsed = [count(views), count(likes), count(comments), count(shares)]
    if (parsed.some((n) => n === null)) {
      setError('Counts must be whole numbers (0 or more).')
      return
    }
    setSaving(true)
    setError(null)
    const result = await saveClipPerformance(clip.id, {
      platform,
      views: parsed[0] as number,
      likes: parsed[1] as number,
      comments: parsed[2] as number,
      shares: parsed[3] as number,
      posted_at: postedAt || null,
      notes: notes.trim() || null,
    })
    setSaving(false)
    if (!result.ok) {
      setError(result.error)
      return
    }
    setEditing(false)
    onSaved()
  }

  const inputClass =
    'w-full rounded-xl border border-ink-border bg-ink-panel px-3 py-2 text-sm text-white'

  return (
    <div className="w-full rounded-xl border border-ink-border bg-ink-panel p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-white">Posted results</h3>
        {saved && !editing ? (
          <button
            type="button"
            onClick={startEdit}
            className="rounded-lg border border-ink-border px-3 py-1.5 text-xs font-semibold text-white hover:bg-ink-panel2"
          >
            Edit
          </button>
        ) : null}
      </div>
      {editing ? (
        <div className="mt-3 space-y-3">
          <label className="block">
            <span className="text-xs text-[var(--color-text-muted)]">Platform</span>
            <select
              value={platform}
              onChange={(e) => setPlatform(e.target.value as 'tiktok' | 'instagram')}
              className={inputClass}
            >
              <option value="tiktok">TikTok</option>
              <option value="instagram">Instagram</option>
            </select>
          </label>
          <div className="grid grid-cols-2 gap-3">
            {(
              [
                ['Views', views, setViews],
                ['Likes', likes, setLikes],
                ['Comments', comments, setComments],
                ['Shares', shares, setShares],
              ] as const
            ).map(([label, value, setValue]) => (
              <label key={label} className="block">
                <span className="text-xs text-[var(--color-text-muted)]">{label}</span>
                <input
                  type="text"
                  inputMode="numeric"
                  value={value}
                  onChange={(e) => setValue(e.target.value)}
                  placeholder="0"
                  className={inputClass}
                />
              </label>
            ))}
          </div>
          <label className="block">
            <span className="text-xs text-[var(--color-text-muted)]">Posted date (optional)</span>
            <input
              type="date"
              value={postedAt}
              onChange={(e) => setPostedAt(e.target.value)}
              className={inputClass}
            />
          </label>
          <label className="block">
            <span className="text-xs text-[var(--color-text-muted)]">Notes (optional)</span>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. posted in the evening"
              maxLength={500}
              className={inputClass}
            />
          </label>
          {error ? (
            <p role="alert" className="text-sm text-red-300">{error}</p>
          ) : null}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => void save()}
              disabled={saving}
              className="rounded-xl btn-aurora px-4 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
            >
              {saving ? 'Saving…' : 'Save'}
            </button>
            <button
              type="button"
              onClick={() => setEditing(false)}
              disabled={saving}
              className="rounded-xl border border-ink-border px-4 py-2 text-sm font-semibold text-white hover:bg-ink-panel2 disabled:opacity-50"
            >
              Cancel
            </button>
          </div>
        </div>
      ) : saved ? (
        <div className="mt-3 space-y-1 text-sm text-white">
          <p>
            <span className="text-[var(--color-text-muted)]">
              {saved.platform === 'tiktok' ? 'TikTok' : 'Instagram'}
              {saved.posted_at ? ` · posted ${saved.posted_at}` : ''} —{' '}
            </span>
            {saved.views.toLocaleString()} views · {saved.likes.toLocaleString()} likes ·{' '}
            {saved.comments.toLocaleString()} comments · {saved.shares.toLocaleString()} shares
          </p>
          {saved.notes ? (
            <p className="text-xs text-[var(--color-text-muted)]">{saved.notes}</p>
          ) : null}
        </div>
      ) : (
        <div className="mt-3">
          <p className="text-sm text-[var(--color-text-muted)]">
            No posted results yet — add the real numbers after you post this clip.
          </p>
          <button
            type="button"
            onClick={startEdit}
            className="mt-3 rounded-xl border border-ink-border px-4 py-2 text-sm font-semibold text-white hover:bg-ink-panel2"
          >
            Add results
          </button>
        </div>
      )}
    </div>
  )
}

/**
 * Batch 18 (2026-11-28): schedule a Ready clip for posting —
 * scheduling side ONLY. Nothing posts automatically: the user
 * picks a platform + future date/time, the row lands in the
 * Posting Schedule queue, they post it themselves from their
 * phone, then mark it Posted there (or Cancel it here). One
 * active schedule per clip per platform — the server enforces
 * it with a 422, and the form pre-checks it too. The picked
 * local time is sent as an ISO UTC string so the stored time
 * is the time the user meant, whatever the server's timezone.
 */
function ClipScheduleForm({
  clip,
  jobPlatform,
  schedules,
  onChanged,
}: {
  clip: JobClip
  jobPlatform: string
  schedules: ScheduledPost[]
  onChanged: () => void
}) {
  const active = schedules.filter(
    (p) => p.clip_id === clip.id && p.status === 'scheduled',
  )
  const [platform, setPlatform] = useState<ScheduledPostPlatform>(
    jobPlatform === 'instagram' ? 'instagram' : 'tiktok',
  )
  const [when, setWhen] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Batch 26: the account this post should go out on (Post now on
  // the schedule page uses it). Empty = schedule only, no account
  // attached — Post now then refuses honestly until one is picked.
  const [accounts, setAccounts] = useState<ConnectedAccount[]>([])
  const [accountId, setAccountId] = useState<number | ''>('')

  useEffect(() => {
    let cancelled = false
    void listConnectedAccounts().then((platforms: PlatformConnection[]) => {
      if (cancelled) return
      setAccounts(
        platforms
          .map((p) => p.account)
          .filter((a): a is ConnectedAccount => a != null),
      )
    })
    return () => {
      cancelled = true
    }
  }, [])

  const platformAccounts = accounts.filter((a) => a.platform === platform)
  // A picked account that belongs to the other platform cannot
  // ride along when the platform changes — reset the picker.
  useEffect(() => {
    if (accountId !== '' && !platformAccounts.some((a) => a.id === accountId)) {
      setAccountId('')
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [platform])

  const alreadyScheduled = active.some((p) => p.platform === platform)
  // datetime-local needs a LOCAL "now" for its min (an ISO string
  // would be UTC and let past local times through).
  const nowLocal = new Date(Date.now() - new Date().getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16)

  const schedule = async () => {
    if (!when) {
      setError('Pick a date and time first.')
      return
    }
    if (new Date(when).getTime() <= Date.now()) {
      setError('Pick a future date and time.')
      return
    }
    setSaving(true)
    setError(null)
    const result = await createScheduledPost(
      clip.id,
      platform,
      new Date(when).toISOString(),
      accountId === '' ? null : accountId,
    )
    setSaving(false)
    if (!result.ok) {
      setError(result.error)
      return
    }
    setWhen('')
    onChanged()
  }

  const cancel = async (id: number) => {
    setSaving(true)
    setError(null)
    const result = await updateScheduledPost(id, { status: 'cancelled' })
    setSaving(false)
    if (!result.ok) {
      setError(result.error)
      return
    }
    onChanged()
  }

  const formatWhen = (iso: string) =>
    new Date(iso).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })

  return (
    <div className="w-full rounded-xl border border-ink-border bg-ink-panel p-4">
      <h3 className="text-sm font-semibold text-white">Schedule post</h3>
      <p className="mt-1 text-xs text-[var(--color-text-muted)]">
        Schedule here, then post from your phone and mark Posted on the Posting Schedule page — or
        Post now from there through a connected account. Nothing is posted automatically.
      </p>
      {active.length > 0 ? (
        <ul className="mt-3 space-y-1">
          {active.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-2 text-sm">
              <span className="rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 text-xs font-semibold text-emerald-300">
                Scheduled · {formatWhen(p.scheduled_at)}
              </span>
              <span className="text-xs text-[var(--color-text-muted)]">
                {p.platform === 'tiktok' ? 'TikTok' : 'Instagram'}
              </span>
              <Link to="/schedule" className="text-xs text-white underline">
                View schedule
              </Link>
              <button
                type="button"
                onClick={() => void cancel(p.id)}
                disabled={saving}
                className="text-xs text-[var(--color-text-muted)] underline disabled:opacity-50"
              >
                Cancel
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="mt-3 flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1 text-xs text-[var(--color-text-muted)]">
          Platform
          <select
            value={platform}
            onChange={(e) =>
              setPlatform(e.target.value as ScheduledPostPlatform)
            }
            aria-label="Platform to schedule on"
            className="rounded-xl border border-ink-border bg-ink-panel px-3 py-2 text-sm text-white"
          >
            <option value="tiktok">TikTok</option>
            <option value="instagram">Instagram</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-[var(--color-text-muted)]">
          Account (for Post now)
          <select
            value={accountId}
            onChange={(e) =>
              setAccountId(e.target.value === '' ? '' : Number(e.target.value))
            }
            aria-label="Connected account to post with"
            className="rounded-xl border border-ink-border bg-ink-panel px-3 py-2 text-sm text-white"
          >
            <option value="">No account — schedule only</option>
            {platformAccounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.account_handle ?? a.account_name ?? 'Connected account'}
                {a.status !== 'connected' ? ` (${a.status})` : ''}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-[var(--color-text-muted)]">
          Date and time
          <input
            type="datetime-local"
            value={when}
            min={nowLocal}
            onChange={(e) => setWhen(e.target.value)}
            aria-label="Date and time to post"
            className="rounded-xl border border-ink-border bg-ink-panel px-3 py-2 text-sm text-white"
          />
        </label>
        <button
          type="button"
          onClick={() => void schedule()}
          disabled={saving || alreadyScheduled}
          className="rounded-xl border border-ink-border px-4 py-2 text-sm font-semibold text-white hover:bg-ink-panel2 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {saving ? 'Scheduling…' : 'Schedule post'}
        </button>
      </div>
      {alreadyScheduled ? (
        <p className="mt-2 text-xs text-[var(--color-text-muted)]">
          Already scheduled on {platform === 'tiktok' ? 'TikTok' : 'Instagram'} —
          cancel it above to pick a different time, or choose the other platform.
        </p>
      ) : null}
      {error ? <p className="mt-2 text-xs text-red-400">{error}</p> : null}
    </div>
  )
}


export function JobDetailPage() {
  const { id } = useParams<{ id: string }>()
  const jobId = Number(id)
  const { user, loading: authLoading } = useAuth()
  // Batch 10 (2026-11-25): platform gating — a feature is off ONLY
  // when the payload says so (`=== false`); loading/unavailable
  // renders everything unchanged.
  const { platform } = usePlatform()
  const rerenderOff = platform?.features.clip_rerender === false
  const favouritesOff = platform?.features.favourites === false
  const thumbnailPickerOff = platform?.features.thumbnail_picker === false
  const { projects, updateProject } = useProjects()
  const [job, setJob] = useState<Job | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [acting, setActing] = useState<'cancel' | 'retry' | null>(null)
  const [downloadingId, setDownloadingId] = useState<number | null>(null)
  const [downloadError, setDownloadError] = useState<string | null>(null)
  // Header: Download All Clips (ZIP) — server-built ZIP of every clip.
  const [zipDownloading, setZipDownloading] = useState(false)
  const [zipMessage, setZipMessage] = useState<string | null>(null)
  const [audioDownloadingId, setAudioDownloadingId] = useState<number | null>(null)
  const [audioError, setAudioError] = useState<string | null>(null)
  const [previewingClip, setPreviewingClip] = useState<JobClip | null>(null)
  // Batch 9: bulk re-render selection (checkboxes on the clip cards).
  const [selectedClips, setSelectedClips] = useState<ReadonlySet<number>>(new Set())
  // Batch 18 (2026-11-28): this job's scheduled posts, for the
  // per-clip "Schedule post" forms below (one fetch per job, not
  // per clip — each form filters by its own clip id).
  const [jobSchedules, setJobSchedules] = useState<ScheduledPost[]>([])
  // Batch 19: the job's transcript for the transcript editor — one
  // fetch per job, loaded when the job is Ready (the worker uploads
  // it during processing). null = loaded but the job has none.
  const [transcript, setTranscript] = useState<TranscriptSegment[] | null>(null)
  const [transcriptLoaded, setTranscriptLoaded] = useState(false)
  const fetchJobSchedules = useCallback(async () => {
    if (!Number.isInteger(jobId) || jobId <= 0) return
    setJobSchedules(await listScheduledPosts({ jobId }))
  }, [jobId])
  const toggleClipSelected = (id: number) =>
    setSelectedClips((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  const requestRef = useRef(0)

  const fetchJob = useCallback(async () => {
    if (!Number.isInteger(jobId) || jobId <= 0) {
      setError('That job id is not valid.')
      setLoading(false)
      return
    }
    const reqId = ++requestRef.current
    const result = await getJob(jobId)
    if (reqId !== requestRef.current) return // stale response
    if (!result.ok) {
      setError(result.error)
    } else {
      setJob(result.job)
      setError(null)
    }
    setLoading(false)
  }, [jobId])

  useEffect(() => {
    requestRef.current += 1
    setJob(null)
    setError(null)
    setLoading(true)
    setTranscript(null)
    setTranscriptLoaded(false)
    void fetchJob()
    void fetchJobSchedules()
  }, [fetchJob, fetchJobSchedules])

  // Batch 19: load the transcript once the job is Ready (it is
  // uploaded while the job processes; a Ready job without one
  // predates this batch or its upload failed — the editor says so).
  useEffect(() => {
    if (!job || job.status !== 'ready' || transcriptLoaded) return
    let cancelled = false
    void getJobTranscript(job.id).then((segments) => {
      if (cancelled) return
      setTranscript(segments)
      setTranscriptLoaded(true)
    })
    return () => {
      cancelled = true
    }
  }, [job?.id, job?.status, transcriptLoaded])

  // Poll every 5s while the job is still running; stop on terminal states.
  // The interval only ticks while the tab is visible (see useVisibleInterval).
  useVisibleInterval(
    () => void fetchJob(),
    POLL_MS,
    !!job && (job.status === 'queued' || job.status === 'processing'),
  )

  // When the job reaches a terminal state, refresh its project's status
  // in the store so Dashboard / My Projects flip without a reload. The
  // status guard makes this a no-op once the store already agrees.
  useEffect(() => {
    if (!job) return
    if (job.status !== 'ready' && job.status !== 'failed') return
    const project = projects.find((p) => p.laravelId === job.project_id)
    if (!project) return
    const next = mapLaravelStatus(job.status)
    if (project.status !== next) updateProject(project.id, { status: next })
  }, [job, projects, updateProject])

  const doCancel = async () => {
    if (!job) return
    if (!window.confirm(`Cancel job #${job.id}? The worker stops and any unfinished clips are discarded.`)) return
    setActing('cancel')
    setActionError(null)
    const result = await cancelJob(job.id)
    setActing(null)
    if (!result.ok) {
      setActionError(result.error)
      return
    }
    setJob(result.job)
  }

  const doRetry = async () => {
    if (!job) return
    setActing('retry')
    setActionError(null)
    const result = await retryJob(job.id)
    setActing(null)
    if (!result.ok) {
      setActionError(result.error)
      return
    }
    setJob(result.job)
  }

  // Header: Download All Clips — every clip in one server-built ZIP
  // (missing files, e.g. wiped by a server restart, are skipped and
  // reported honestly instead of failing the whole download).
  const doDownloadAllZip = async () => {
    if (!job || job.clips.length === 0) return
    setZipDownloading(true)
    setZipMessage(null)
    const result = await downloadClipsZip(job.clips.map((c) => c.id))
    setZipDownloading(false)
    if (!result.ok) {
      setZipMessage(result.error)
      return
    }
    setZipMessage(
      result.skipped > 0
        ? `ZIP downloaded with ${result.included} clip${result.included === 1 ? '' : 's'} — ${result.skipped} skipped (file${result.skipped === 1 ? '' : 's'} removed on a server restart).`
        : `ZIP downloaded with ${result.included} clip${result.included === 1 ? '' : 's'}.`,
    )
  }

  // Header: Download captions (.txt) — every clip's title, caption
  // and hashtags in one file, ready to paste when posting.
  const downloadCaptions = () => {
    if (!job) return
    const blob = new Blob([`Job #${job.id} — Post captions\n\n${captionsText}\n`], {
      type: 'text/plain',
    })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `job-${job.id}-captions.txt`
    a.click()
    URL.revokeObjectURL(url)
  }

  const doDownload = async (clip: JobClip) => {
    setDownloadingId(clip.id)
    setDownloadError(null)
    const result = await downloadClip(clip)
    setDownloadingId(null)
    if (!result.ok) setDownloadError(result.error)
  }

  const doDownloadAudio = async (clip: JobClip) => {
    setAudioDownloadingId(clip.id)
    setAudioError(null)
    const result = await downloadClipAudio(clip)
    setAudioDownloadingId(null)
    if (!result.ok) setAudioError(result.error)
  }

  // While the stored session is still being verified, show a loading
  // state — never the sign-in prompt for a signed-in user.
  if (authLoading) {
    return (
      <div>
        <PageHeader title="Job" subtitle="Checking sign-in…" />
        <div className="flex items-center gap-3 rounded-2xl border border-ink-border bg-ink-panel p-6 text-sm text-white">
          <Loader2 className="h-5 w-5 animate-spin text-brand-light" />
          Checking sign-in…
        </div>
      </div>
    )
  }

  if (!user) {
    return (
      <div>
        <PageHeader title="Job" subtitle="Job detail." />
        <EmptyState
          title="Sign in to view this job"
          description="Jobs are tied to your account. Sign in to see this job and its clips."
          action={
            <Link
              to="/login"
              className="rounded-xl btn-aurora px-5 py-2.5 text-sm font-semibold text-white"
            >
              Sign in
            </Link>
          }
        />
      </div>
    )
  }

  if (loading) {
    return (
      <div>
        <PageHeader title="Job" subtitle="Loading…" />
        <div className="flex items-center gap-3 rounded-2xl border border-ink-border bg-ink-panel p-6 text-sm text-white">
          <Loader2 className="h-5 w-5 animate-spin text-brand-light" />
          Loading job #{Number.isInteger(jobId) ? jobId : id}…
        </div>
      </div>
    )
  }

  if (error || !job) {
    return (
      <div>
        <PageHeader title="Job not found" subtitle="This job could not be loaded." />
        <EmptyState
          title="Job not found"
          description={error ?? 'This job does not exist or belongs to another account.'}
          action={
            <Link
              to="/jobs"
              className="rounded-xl btn-aurora px-5 py-2.5 text-sm font-semibold text-white"
            >
              Back to My Jobs
            </Link>
          }
        />
      </div>
    )
  }

  const isActive = job.status === 'queued' || job.status === 'processing'
  const isTerminal = job.status === 'ready' || job.status === 'failed' || job.status === 'cancelled'
  const hasProgress = typeof job.progress === 'number'

  // Batch 9: Variant B clips render directly after their Variant A
  // (originals best-viral-score first, variants in id order). A
  // variant whose parent is missing still shows, at the end, instead
  // of vanishing.
  const orderedClips = (() => {
    // Batch 18: a series lists in PART order (source time), not
    // viral-score order — "Part 2 of 3" must sit after Part 1.
    const isSeries =
      typeof job.settings?.series_parts === 'number' &&
      job.settings.series_parts >= 2
    const originals = [...job.clips]
      .filter((c) => c.variant_of_clip_id == null)
      .sort((a, b) =>
        isSeries
          ? (a.start_seconds ?? 0) - (b.start_seconds ?? 0)
          : (b.score ?? -1) - (a.score ?? -1),
      )
    const ordered = originals.flatMap((o) => [
      o,
      ...job.clips
        .filter((v) => v.variant_of_clip_id === o.id)
        .sort((a, b) => a.id - b.id),
    ])
    const seen = new Set(ordered.map((c) => c.id))
    ordered.push(...job.clips.filter((c) => !seen.has(c.id)))
    return ordered
  })()

  // Header: Download captions (.txt) — every clip's title, caption
  // and hashtags in one file (Batch 12's text, kept after the
  // campaign section was removed).
  const captionsText = job.clips
    .map((c) =>
      [c.title_suggestion ?? c.title, c.post_caption ?? '', (c.hashtags ?? []).join(' ')]
        .filter((p) => p !== '')
        .join('\n'),
    )
    .filter((t) => t !== '')
    .join('\n\n')
  const hasCaptionData = captionsText !== ''

  return (
    <div>
      <PageHeader
        title={`Job #${job.id}`}
        subtitle={jobSummary(job)}
        actions={
          <Link
            to="/jobs"
            className="flex items-center gap-2 rounded-xl border border-ink-border bg-ink-panel2 px-4 py-2.5 text-sm font-semibold text-white hover:bg-ink-border"
          >
            <ArrowLeft className="h-4 w-4" /> All jobs
          </Link>
        }
      />

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <div className="space-y-4 xl:col-span-2">
          {/* Status */}
          <section className="rounded-2xl border border-ink-border bg-ink-panel p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <JobStatusPill status={job.status} />
                {job.intro_applied || job.outro_applied ? (
                  <span className="rounded-full border border-emerald-500/40 bg-emerald-500/10 px-3 py-1 text-xs font-semibold text-emerald-300">
                    {job.intro_applied && job.outro_applied
                      ? 'Intro + outro applied'
                      : job.intro_applied
                        ? 'Intro applied'
                        : 'Outro applied'}
                  </span>
                ) : null}
                {isActive ? (
                  <span className="flex items-center gap-2 text-sm text-[var(--color-text-muted)]">
                    <Loader2 className="h-4 w-4 animate-spin text-brand-light" />
                    Updating every 5s
                  </span>
                ) : null}
              </div>
              <div className="flex gap-2">
                {!isTerminal ? (
                  <button
                    type="button"
                    onClick={() => void doCancel()}
                    disabled={acting !== null}
                    className="flex items-center gap-2 rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-2.5 text-sm font-semibold text-red-300 hover:bg-red-500/20 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {acting === 'cancel' ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <X className="h-4 w-4" />
                    )}
                    Cancel job
                  </button>
                ) : null}
                {job.status === 'failed' ? (
                  <button
                    type="button"
                    onClick={() => void doRetry()}
                    disabled={acting !== null}
                    className="flex items-center gap-2 rounded-xl btn-aurora px-4 py-2.5 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {acting === 'retry' ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <RotateCcw className="h-4 w-4" />
                    )}
                    Retry job
                  </button>
                ) : null}
                {job.status === 'ready' ? (
                  <>
                    <button
                      type="button"
                      onClick={() => void doDownloadAllZip()}
                      disabled={zipDownloading || job.clips.length === 0}
                      title="Download every clip in one ZIP file."
                      className="flex items-center gap-2 rounded-xl btn-aurora px-4 py-2.5 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {zipDownloading ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Download className="h-4 w-4" />
                      )}
                      Download All Clips
                    </button>
                    {hasCaptionData ? (
                      <button
                        type="button"
                        onClick={downloadCaptions}
                        title="Download every clip's title, caption and hashtags as one text file."
                        className="flex items-center gap-2 rounded-xl border border-ink-border bg-ink-panel2 px-4 py-2.5 text-sm font-semibold text-white hover:bg-ink-border"
                      >
                        <Download className="h-4 w-4" />
                        Download captions (.txt)
                      </button>
                    ) : null}
                    <CopyButton
                      text={window.location.href}
                      label="Copy job link"
                      className="flex shrink-0 items-center gap-2 rounded-xl border border-ink-border bg-ink-panel2 px-4 py-2.5 text-sm font-semibold text-white hover:bg-ink-border"
                    />
                  </>
                ) : null}
              </div>
            </div>
            {zipMessage ? (
              <p className="mt-3 text-sm text-white/80">{zipMessage}</p>
            ) : null}

            {job.stage ? (
              <p className="mt-4 text-sm text-white">
                Stage: <span className="font-semibold">{job.stage}</span>
              </p>
            ) : null}
            {hasProgress ? (
              <div className="mt-3">
                <div
                  className="h-2 overflow-hidden rounded-full bg-ink-panel2"
                  role="progressbar"
                  aria-valuenow={job.progress ?? 0}
                  aria-valuemin={0}
                  aria-valuemax={100}
                >
                  <div
                    className="progress-shimmer h-full rounded-full bg-gradient-to-r from-[#7c3aed] via-[#d946ef] to-[#22d3ee] transition-all"
                    style={{ width: `${Math.max(0, Math.min(100, job.progress ?? 0))}%` }}
                  />
                </div>
                <p className="mt-1 text-xs text-[var(--color-text-muted)]">
                  {job.progress}% — reported by the worker, not estimated.
                </p>
              </div>
            ) : isActive ? (
              <p className="mt-3 text-sm text-[var(--color-text-muted)]">
                The worker has not reported a measurable percentage for this
                stage yet — showing the stage only, no estimated progress.
              </p>
            ) : null}

            {/* Batch 11: queue position + estimated wait (refreshes
                with the 5s poll while the job is queued/processing). */}
            {(job.status === 'queued' || job.status === 'processing') && job.queue ? (
              <div className="mt-4 rounded-xl border border-ink-border bg-ink-panel2 px-4 py-3">
                <QueueInfo queue={job.queue} />
                {job.queue.status === 'queued' && job.queue.note ? (
                  <p className="mt-1 text-xs text-[var(--color-text-muted)]">{job.queue.note}</p>
                ) : null}
              </div>
            ) : null}

            {job.status === 'failed' ? (
              <div role="alert" className="mt-4 rounded-xl border border-red-500/40 bg-red-500/10 p-4">
                <p className="flex items-center gap-2 text-sm font-semibold text-red-300">
                  <AlertTriangle className="h-4 w-4" /> This job failed
                </p>
                {job.error_code ? (
                  <p className="mt-2 text-xs text-red-200/70">Error code: {job.error_code}</p>
                ) : null}
                <p className="mt-1 break-words text-sm text-red-200/90">
                  {job.error_message ?? 'No failure reason was reported.'}
                </p>
                {job.retry_count ? (
                  <p className="mt-2 text-xs text-red-200/70">
                    Auto-retried {job.retry_count} time{job.retry_count > 1 ? 's' : ''} after a transient error.
                  </p>
                ) : null}
                {job.failure_history && job.failure_history.length > 1 ? (
                  <div className="mt-3 border-t border-red-500/20 pt-2">
                    <p className="text-xs font-semibold text-red-200">Previous attempts</p>
                    <ul className="mt-1 space-y-1">
                      {job.failure_history.slice(0, -1).map((attempt, i) => (
                        <li key={i} className="break-words text-xs text-red-200/70">
                          {attempt.reason}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                <p className="mt-2 text-xs text-red-200/70">
                  Your source and settings are preserved — retry re-queues the
                  same job.
                </p>
              </div>
            ) : null}

            {job.status === 'cancelled' ? (
              <p className="mt-4 rounded-xl border border-ink-border bg-ink-panel2 px-4 py-3 text-sm text-[var(--color-text-muted)]">
                This job was cancelled. Create a new job to try again with the
                same settings.
              </p>
            ) : null}


            {actionError ? (
              <p role="alert" className="mt-4 rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-300">
                {actionError}
              </p>
            ) : null}

            {/* Batch 23: badges for faceless / 4K / avatar used on
                this job. Only when the settings say so — absent
                means the job predates the batch, so no badge
                (never a badge for a render that did not use it).
                The job note above already carries the detail
                lines; these badges do not duplicate them. */}
            {job.settings &&
            (job.settings.faceless === true ||
              job.settings.export_resolution === '2160p' ||
              (typeof job.settings.avatar_id === 'string' &&
                job.settings.avatar_id.trim() !== '')) ? (
              <div className="mt-4 flex flex-wrap gap-2">
                {job.settings.faceless === true ? (
                  <span className="rounded-full border border-violet-500/40 bg-violet-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-violet-300">
                    Faceless video
                  </span>
                ) : null}
                {job.settings.export_resolution === '2160p' ? (
                  <span className="rounded-full border border-sky-500/40 bg-sky-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-sky-300">
                    4K (2160p)
                  </span>
                ) : null}
                {typeof job.settings.avatar_id === 'string' &&
                job.settings.avatar_id.trim() !== '' ? (
                  <span className="rounded-full border border-teal-500/40 bg-teal-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-teal-300">
                    Avatar: {job.settings.avatar_id.trim()}
                  </span>
                ) : null}
              </div>
            ) : null}

            <dl className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
              {[
                ['Created', formatTime(job.created_at)],
                ['Started', formatTime(job.started_at)],
                ['Finished', formatTime(job.finished_at)],
                ['Clips', `${job.clips.length} of ${job.settings?.clip_count ?? '?'}`],
              ].map(([label, value]) => (
                <div key={label} className="rounded-xl bg-ink-panel2 p-3">
                  <dt className="text-xs text-[var(--color-text-muted)]">{label}</dt>
                  <dd className="mt-1 break-words text-sm font-medium text-white">{value}</dd>
                </div>
              ))}
            </dl>
          </section>


          {/* Clips — best viral score first so the strongest clip is on top */}
          <section className="rounded-2xl border border-ink-border bg-ink-panel p-6">
            <h2 className="flex items-center gap-2 text-lg font-semibold text-white">
              <Film className="h-5 w-5 text-brand-light" />
              Clips ({job.clips.length})
            </h2>
            <p className="mt-1 text-xs text-[var(--color-text-muted)]">
              Viral score is an estimate from each clip&apos;s speech, gameplay, energy and scene
              signals — not a guarantee it will go viral.
            </p>
            {job.settings?.clip_count != null &&
            job.clips.length > 0 &&
            job.clips.length < job.settings.clip_count ? (
              <p className="mt-2 text-xs text-amber-300">
                Only {job.clips.length} of {job.settings.clip_count} requested clips fit this
                source — the rest had no usable speech or would overlap a clip already picked.
                Shorter clips or a longer, talk-heavy source fits more.
              </p>
            ) : null}
            {/* Batch 18: a series groups its clips with part
                numbers — the list below is in part order. */}
            {typeof job.settings?.series_parts === 'number' &&
            job.settings.series_parts >= 2 ? (
              <p className="mt-2 rounded-xl border border-fuchsia-500/40 bg-fuchsia-500/10 px-3 py-2 text-xs text-fuchsia-200">
                Series — {job.settings.series_parts} parts
                {typeof job.settings.series_title === 'string' &&
                job.settings.series_title.trim()
                  ? ` — “${job.settings.series_title.trim()}”`
                  : ''}
                . One clip per part, in order.
              </p>
            ) : null}
            {selectedClips.size > 0 && !rerenderOff ? (
              <BulkRerenderBar
                clipIds={[...selectedClips]}
                onDone={() => void fetchJob()}
              />
            ) : null}
            {job.clips.length === 0 ? (
              <p className="mt-3 text-sm text-[var(--color-text-muted)]">
                {job.status === 'ready'
                  ? 'The job is marked ready but no clips were returned. Check again in a moment — if it stays empty, the worker may have finished without uploading clips.'
                  : isActive
                    ? 'No clips yet — they appear here as the worker renders and validates them.'
                    : 'No clips were produced for this job.'}
              </p>
            ) : (
              <ul className="mt-4 space-y-3">
                {orderedClips
                  .map((clip) => {
                    const viral = viralScore(clip.score)
                    return (
                  <li
                    key={clip.id}
                    className="aurora-card flex flex-wrap items-center gap-4 rounded-xl border border-ink-border bg-ink-panel2 p-4"
                  >
                    {rerenderOff ? null : (
                      <input
                        type="checkbox"
                        checked={selectedClips.has(clip.id)}
                        onChange={() => toggleClipSelected(clip.id)}
                        aria-label={`Select ${clip.title} for bulk re-render`}
                        className="h-4 w-4 shrink-0 accent-fuchsia-500"
                      />
                    )}
                    <ClipThumbnail
                      clipId={clip.id}
                      hasThumbnail={clip.thumbnail_path != null}
                      alt={`First frame of ${clip.title}`}
                      className="h-24 w-14 shrink-0 rounded-xl object-cover"
                    />
                    <div
                      className={`flex shrink-0 flex-col items-center rounded-xl border px-3 py-2 ${VIRAL_TONE_CLASS[viral.tone]}`}
                      title="Viral score — estimate from speech, gameplay, energy and scene signals"
                    >
                      <span className="text-xl font-bold leading-none">
                        {viral.value ?? '—'}
                      </span>
                      <span className="mt-1 max-w-24 text-center text-[10px] leading-tight">
                        {viral.value != null ? 'Viral score' : viral.label}
                      </span>
                    </div>
                    <div className="min-w-[15rem] flex-1">
                      <p className="truncate font-semibold text-white">
                        {clip.title}
                        {clip.variant_of_clip_id != null ? (
                          <span className="ml-2 rounded-full border border-fuchsia-500/40 bg-fuchsia-500/10 px-2 py-0.5 align-middle text-[10px] font-semibold text-fuchsia-300">
                            Variant B
                          </span>
                        ) : null}
                      </p>
                      {viral.value != null ? (
                        <p className="mt-0.5 text-xs font-medium text-[var(--color-text-muted)]">
                          {viral.label}
                        </p>
                      ) : null}
                      <p className="mt-0.5 text-sm text-[var(--color-text-muted)]">
                        {clip.duration_seconds != null
                          ? `${formatDuration(clip.duration_seconds)} · `
                          : ''}
                        {clip.aspect_ratio ? `${clip.aspect_ratio} · ` : ''}
                        {clip.file_size_bytes != null ? formatBytes(clip.file_size_bytes) : 'Size unknown'}
                        {clip.start_seconds != null && clip.end_seconds != null
                          ? ` · ${formatDuration(clip.start_seconds)}–${formatDuration(clip.end_seconds)} in source`
                          : ''}
                      </p>
                      {clip.reason ? (
                        <p className="mt-1 line-clamp-2 text-xs text-[var(--color-text-muted)]">{clip.reason}</p>
                      ) : null}
                      {clip.transcript_excerpt ? (
                        <p className="mt-1 line-clamp-2 text-xs italic text-[var(--color-text-muted)]">
                          “{clip.transcript_excerpt}”
                        </p>
                      ) : null}
                      <ScoreBreakdown breakdown={clip.score_breakdown} />
                      {/* Batch 15: hook score + retention curve (both
                          estimates) and the loop-ready chip. */}
                      <HookBadge clip={clip} />
                      {/* Batch 23: gaze score — measured, or honestly
                          "not measured" (never a made-up number). */}
                      <GazeScore clip={clip} />
                      <RetentionSparkline curve={clip.retention_curve} />
                      <ViralChecklist clip={clip} job={job} />
                      {/* Batch 13: the grade this clip actually
                          rendered with. Auto carries the picker's
                          reason; a manual look is the "chosen look";
                          'none' shows Off. Old clips (pre-Batch 13)
                          fall back to the job's setting. */}
                      {clip.colour_grade_applied ? (
                        <p className="mt-1 text-xs text-[var(--color-text-muted)]">
                          Colour grade: {COLOUR_GRADE_LABELS[clip.colour_grade_applied as ColourGrade] ?? clip.colour_grade_applied}
                          {clip.colour_grade_reason ? ` — ${clip.colour_grade_reason}` : ' (chosen look)'}
                        </p>
                      ) : job.settings?.colour_grade && job.settings.colour_grade !== 'none' ? (
                        job.settings.colour_grade === 'auto' ? (
                          <p className="mt-1 text-xs text-[var(--color-text-muted)]">
                            Colour grade: Auto — grade not recorded for this clip
                          </p>
                        ) : (
                          <p className="mt-1 text-xs text-[var(--color-text-muted)]">
                            Colour grade: {COLOUR_GRADE_LABELS[job.settings.colour_grade as ColourGrade] ?? job.settings.colour_grade} (chosen look)
                          </p>
                        )
                      ) : (
                        <p className="mt-1 text-xs text-[var(--color-text-muted)]">
                          Colour grade: Off
                        </p>
                      )}
                    </div>
                    {/* Batch 10: re-render (single + variant) is hidden
                        with an honest note when clip re-render is off. */}
                    {rerenderOff ? (
                      <p className="mt-3 w-full text-xs text-[var(--color-text-muted)]">
                        Clip re-render is disabled by the admin.
                      </p>
                    ) : (
                      <>
                        <ClipRerenderControl
                          clip={clip}
                          onRerendered={() => void fetchJob()}
                        />
                        {clip.variant_of_clip_id == null ? (
                          <ClipVariantControl
                            clip={clip}
                            onVariantReady={() => void fetchJob()}
                          />
                        ) : null}
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => setPreviewingClip(clip)}
                      className="flex shrink-0 items-center gap-2 rounded-xl border border-ink-border px-4 py-2.5 text-sm font-semibold text-white hover:bg-ink-panel2"
                    >
                      <Play className="h-4 w-4" />
                      Preview
                    </button>
                    <button
                      type="button"
                      onClick={() => void doDownload(clip)}
                      disabled={downloadingId === clip.id}
                      className="flex shrink-0 items-center gap-2 rounded-xl btn-aurora px-4 py-2.5 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {downloadingId === clip.id ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Download className="h-4 w-4" />
                      )}
                      {downloadingId === clip.id ? 'Downloading…' : 'Download'}
                    </button>
                    {clip.status === 'ready' ? (
                      <button
                        type="button"
                        onClick={() => void doDownloadAudio(clip)}
                        disabled={audioDownloadingId === clip.id}
                        className="flex shrink-0 items-center gap-2 rounded-xl border border-ink-border px-4 py-2.5 text-sm font-semibold text-white hover:bg-ink-panel2 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {audioDownloadingId === clip.id ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <Music className="h-4 w-4" />
                        )}
                        {audioDownloadingId === clip.id ? 'Downloading…' : 'Audio'}
                      </button>
                    ) : null}
                    {/* Batch 24: shareable clip link (signed, expiring,
                        revocable) — ready clips only. */}
                    <ClipShareControl clip={clip} />
                    {/* Batch 10: favourite hearts are hidden when
                        favourites are off. */}
                    {favouritesOff ? null : (
                      <ClipFavouriteButton clip={clip} onChanged={() => void fetchJob()} />
                    )}
                    {/* Batch 10: thumbnail picker hidden when off. */}
                    {thumbnailPickerOff ? null : (
                      <div className="w-full border-t border-ink-border/60 pt-3">
                        <ClipThumbnailPicker clip={clip} onChanged={() => void fetchJob()} />
                      </div>
                    )}
                    {/* Batch 12: per-clip attached post caption. */}
                    <PostCaptionCard clip={clip} />
                    {/* AI hook rewrite (List #2 item 8): the
                        Gemini-written hook + description, next to
                        the clip's own original opening line. */}
                    <AiHookCard clip={clip} />
                    {/* Batch 25: hook variants — pick the best hook
                        and re-render the clip with it. */}
                    <HookVariantsCard clip={clip} onRerendered={() => void fetchJob()} />
                    {/* Batch 19: B-roll chip — only when stock footage
                        actually landed in this clip's render. */}
                    {clip.b_roll_applied ? (
                      <p className="mt-1 w-full text-xs text-[var(--color-text-muted)]">
                        B-roll: stock footage applied
                        {clip.b_roll_source_url ? (
                          <>
                            {' — '}
                            <a
                              href={clip.b_roll_source_url}
                              target="_blank"
                              rel="noreferrer"
                              className="underline hover:text-white"
                            >
                              Pexels source
                            </a>
                          </>
                        ) : null}
                      </p>
                    ) : null}
                    {/* Batch 19: transcript editor — word-level cuts,
                        re-rendered through the existing path. */}
                    <TranscriptEditor
                      clip={clip}
                      segments={transcript}
                      loaded={transcriptLoaded}
                      onEdited={() => void fetchJob()}
                    />
                    {/* Batch 15: user-entered posted results. */}
                    <PostedResultsForm clip={clip} onSaved={() => void fetchJob()} />
                    {/* Batch 18: schedule this Ready clip for
                        posting (scheduling only — nothing posts
                        automatically). */}
                    {clip.status === 'ready' ? (
                      <ClipScheduleForm
                        clip={clip}
                        jobPlatform={job.settings?.platform ?? 'tiktok'}
                        schedules={jobSchedules}
                        onChanged={() => void fetchJobSchedules()}
                      />
                    ) : null}
                  </li>
                    )
                  })}
              </ul>
            )}
            {downloadError ? (
              <p role="alert" className="mt-4 rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-300">
                Download failed: {downloadError}
              </p>
            ) : null}
            {audioError ? (
              <p role="alert" className="mt-4 rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-300">
                Audio download failed: {audioError}
              </p>
            ) : null}
            {previewingClip ? (
              <ClipPlayerModal
                clip={previewingClip}
                onClose={() => setPreviewingClip(null)}
              />
            ) : null}
          </section>
        </div>

        {/* Right rail — source + exact settings */}
        <aside className="space-y-4">
          <div className="rounded-2xl border border-ink-border bg-ink-panel p-6">
            <h2 className="text-lg font-semibold text-white">Source</h2>
            {job.source_type === 'link' && job.source_url ? (
              <a
                href={job.source_url}
                target="_blank"
                rel="noreferrer"
                className="mt-3 block break-all text-sm text-brand-light hover:underline"
              >
                {job.source_url}
              </a>
            ) : (
              <p className="mt-3 text-sm text-white">Uploaded video file</p>
            )}
            <p className="mt-2 text-xs text-[var(--color-text-muted)]">
              Project #{job.project_id} · Job #{job.id} · internal state “{job.state}”
            </p>
          </div>

          <div className="rounded-2xl border border-ink-border bg-ink-panel p-6">
            <h2 className="text-lg font-semibold text-white">Settings used</h2>
            <dl className="mt-4 space-y-3 text-sm">
              {settingRows(job).map(([label, value]) => (
                <div key={label} className="flex items-start justify-between gap-3">
                  <dt className="shrink-0 text-[var(--color-text-muted)]">{label}</dt>
                  <dd className="break-words text-right font-medium text-white">{value}</dd>
                </div>
              ))}
            </dl>
            {settingRows(job).length === 0 ? (
              <p className="mt-3 text-sm text-[var(--color-text-muted)]">
                The server did not return settings for this job.
              </p>
            ) : null}
          </div>
        </aside>
      </div>
    </div>
  )
}
