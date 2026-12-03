import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Check,
  Copy,
  Crop,
  Download,
  FileVideo,
  FlipHorizontal2,
  FolderOpen,
  Gauge,
  LayoutTemplate,
  Music,
  Pause,
  PictureInPicture2,
  Play,
  Plus,
  RotateCw,
  Save,
  Sparkles,
  Split,
  Sticker,
  Trash2,
  Type,
  Upload,
  Volume2,
  X,
} from 'lucide-react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { EmptyState } from '../components/EmptyState'
import { PageHeader } from '../components/PageHeader'
import { formatBytes, formatDuration } from '../lib/format'
import {
  applyChromaKey,
  applyTemplate,
  blankEdit,
  BLEND_MODES,
  DEFAULT_CHROMA_KEY,
  DEFAULT_COLOR_ADJUST,
  EDIT_TEMPLATES,
  editDuration,
  EFFECTS,
  FILTERS,
  isFrozenSegment,
  loadDraft,
  MASKS,
  musicFadeFactor,
  newId,
  outputSize,
  pruneZeroLengthSegments,
  RATIOS,
  saveDraft,
  segmentAt,
  segmentPosFromSource,
  segmentSourceAt,
  segmentSpeedAt,
  segmentTimelineLength,
  segmentTimelineStart,
  SPEED_CURVES,
  SPEEDS,
  stickerVisualState,
  TEXT_ANIMATIONS,
  TEXT_FONTS,
  TEXT_STYLES,
  textVisualState,
  TRANSITIONS,
  VOICE_EFFECTS,
  type ColorAdjust,
  type EditorEdit,
  type MaskId,
  type MusicKind,
  type MusicTrack,
  type OverlayKeyframe,
  type PipOverlay,
  type StickerOverlay,
  type TextOverlay,
  type VideoSegment,
} from '../lib/editor-model'
import { isAutoCaptionsAvailable, transcribeVideoFile } from '../lib/editor-captions'
import { isSegmenterLoaded, loadSegmenter, segmentPersonFrame } from '../lib/editor-segmentation'
import { captureVideoFrame, drawVideoFrame, renderEditorExport } from '../lib/editor-export'
import { searchMusicTracks, type MusicTrackItem } from '../lib/mediaLibrary'
import {
  getProject,
  getProjectFile,
  getProjectVideoUrl,
  setProjectFile,
  useProjects,
  type ProjectRecord,
} from '../state/projects'

type ToolTab = 'templates' | 'edit' | 'audio' | 'text' | 'stickers' | 'pip' | 'effects' | 'ratio'

type Selection =
  | { kind: 'segment'; id: string }
  | { kind: 'text'; id: string }
  | { kind: 'sticker'; id: string }
  | { kind: 'pip'; id: string }
  | { kind: 'pip2'; id: string }
  | { kind: 'music'; id: string }
  | null

const STICKERS = [
  '🔥', '❤️', '⭐', '😂', '🎉', '👑', '💯', '✨',
  '🙌', '😍', '🎬', '🎵', '⚡', '🌈', '💥', '🐱',
  '🐶', '👏', '😎', '💡', '🎸', '🎤', '🚀', '🌟',
  '💎', '🍕', '🎮', '🏀', '🎨', '📸', '🦁', '🐼',
  '🦄', '🌙', '☀️', '❄️', '⚽', '🎯',
]

/** Plain unicode shapes — our own, no image assets. */
const SHAPE_STICKERS = ['●', '▲', '■', '◆', '★', '♥', '♦', '⬛', '⬜']

const TEXT_COLORS = ['#ffffff', '#facc15', '#000000', '#ef4444', '#22d3ee', '#4ade80', '#f472b6']

/** CSS mask for an overlay in the HTML preview (round 3 §4) — mirrors
 * the canvas mask the export applies to the same overlay. */
function maskStyle(mask: MaskId | undefined): React.CSSProperties {
  switch (mask ?? 'none') {
    case 'circle':
      return { clipPath: 'ellipse(50% 50% at 50% 50%)' }
    case 'rect':
      return { clipPath: 'inset(8% round 12px)' }
    case 'gradient':
      return {
        maskImage: 'linear-gradient(to bottom, black 60%, transparent 100%)',
        WebkitMaskImage: 'linear-gradient(to bottom, black 60%, transparent 100%)',
      }
    case 'none':
    default:
      return {}
  }
}

function MaskPicker({ value, onChange }: { value: MaskId; onChange: (m: MaskId) => void }) {
  return (
    <div>
      <span className="text-xs text-[var(--color-text-muted)]">Mask</span>
      <span className="mt-2 flex flex-wrap gap-1" role="group" aria-label="Mask">
        {MASKS.map((m) => (
          <button
            key={m.id}
            type="button"
            onClick={() => onChange(m.id)}
            aria-pressed={value === m.id}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
              value === m.id
                ? 'bg-brand text-white'
                : 'border border-ink-border bg-ink-panel2 text-[var(--color-text-muted)]'
            }`}
          >
            {m.label}
          </button>
        ))}
      </span>
    </div>
  )
}

function ColorSlider(props: {
  label: string
  value: number
  min: number
  max: number
  step: number
  display: string
  onChange: (v: number) => void
}) {
  return (
    <label className="block">
      <span className="flex items-center justify-between text-xs text-[var(--color-text-muted)]">
        <span>{props.label}</span>
        <span className="text-white tabular-nums">{props.display}</span>
      </span>
      <input
        type="range"
        min={props.min}
        max={props.max}
        step={props.step}
        value={props.value}
        onChange={(e) => props.onChange(Number(e.target.value))}
        aria-label={props.label}
        className="mt-1 w-full accent-[#7C3AED]"
      />
    </label>
  )
}

/** Where the filmstrip frames are captured (fractions of the source). */
const FRAME_FRACTIONS = [0.05, 0.17, 0.29, 0.41, 0.53, 0.65, 0.77, 0.89]

const TOOLS: { id: ToolTab; label: string; icon: typeof Type }[] = [
  { id: 'templates', label: 'Templates', icon: LayoutTemplate },
  { id: 'edit', label: 'Edit', icon: Split },
  { id: 'audio', label: 'Audio', icon: Music },
  { id: 'text', label: 'Text', icon: Type },
  { id: 'stickers', label: 'Stickers', icon: Sticker },
  { id: 'pip', label: 'PIP', icon: PictureInPicture2 },
  { id: 'effects', label: 'Effects', icon: Sparkles },
  { id: 'ratio', label: 'Ratio', icon: Crop },
]

/** Detail line under a project in the picker: duration/resolution,
 * plus the filename only when it names a different file than the
 * title. The wizard names the project after the uploaded file
 * (without its extension), so showing both echoes the same name
 * twice — "source" and "source source.mp4 · 2:50 · 1280×720". */
function pickerDetail(p: ProjectRecord): string {
  const stem = p.fileName.replace(/\.[^.]+$/, '')
  const parts = [
    ...(stem && stem !== p.title ? [p.fileName] : []),
    ...(p.durationSeconds != null ? [formatDuration(p.durationSeconds)] : []),
    ...(p.width && p.height ? [`${p.width}×${p.height}`] : []),
  ]
  return parts.length > 0 ? parts.join(' · ') : '—'
}

/**
 * Studio Editor — CapCut-style editor (see
 * ~/workspace/studio-editor-video/editor-spec.md).
 *
 * A project edit is a list of video segments (the source cut into
 * pieces) plus text / sticker / picture-in-picture overlays and a
 * music track, all on a multi-track timeline. The preview draws the
 * composition to a canvas (same code as the export), overlays are
 * HTML so they can be dragged, and Export records the composition
 * in the browser with MediaRecorder into a real video file.
 * Source files stay in browser memory only, as before.
 */
export function EditorPage() {
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const { projects, updateProject } = useProjects()
  const projectId = searchParams.get('project')
  const project = projectId ? getProject(projectId) : undefined

  const [edit, setEdit] = useState<EditorEdit | null>(null)
  const editRef = useRef<EditorEdit | null>(null)
  const [tool, setTool] = useState<ToolTab>('edit')
  const [selection, setSelection] = useState<Selection>(null)
  const [isPlaying, setIsPlaying] = useState(false)
  const [playhead, setPlayheadState] = useState(0)
  const playheadRef = useRef(0)
  const [videoDuration, setVideoDuration] = useState<number | null>(null)
  const [quality, setQuality] = useState<720 | 1080>(720)
  const [exporting, setExporting] = useState(false)
  const [exportProgress, setExportProgress] = useState(0)
  const [exportMessage, setExportMessage] = useState<string | null>(null)
  const [draftMessage, setDraftMessage] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [newText, setNewText] = useState('')
  const [fileTick, setFileTick] = useState(0)
  const [frames, setFrames] = useState<string[]>([])
  const [previewBox, setPreviewBox] = useState({ w: 0, h: 0 })
  const [extractNote, setExtractNote] = useState<string | null>(null)
  // Library music (Openverse via the media library).
  const [musicQuery, setMusicQuery] = useState('')
  const [musicResults, setMusicResults] = useState<MusicTrackItem[]>([])
  const [musicSearching, setMusicSearching] = useState(false)
  const [musicError, setMusicError] = useState<string | null>(null)
  const [addingLibraryId, setAddingLibraryId] = useState<string | null>(null)
  // Voiceover recording.
  const [recording, setRecording] = useState(false)
  const [recElapsed, setRecElapsed] = useState(0)
  const [voiceoverError, setVoiceoverError] = useState<string | null>(null)

  // Music / PIP files live in memory (never in the edit JSON).
  const [musicFiles, setMusicFiles] = useState<Map<string, File>>(new Map())
  const [musicUrls, setMusicUrls] = useState<Map<string, string>>(new Map())
  const [pipFiles, setPipFiles] = useState<Map<string, File>>(new Map())
  const [pipUrls, setPipUrls] = useState<Map<string, string>>(new Map())
  const [pip2Files, setPip2Files] = useState<Map<string, File>>(new Map())
  const [pip2Urls, setPip2Urls] = useState<Map<string, string>>(new Map())
  // Auto captions (round 3 §9).
  const [capAvailable, setCapAvailable] = useState<boolean | null>(null)
  const [capRunning, setCapRunning] = useState(false)
  const [capNote, setCapNote] = useState<string | null>(null)
  // Background removal (round 3 §8/§10).
  const [segState, setSegState] = useState<'idle' | 'loading' | 'ready' | 'unavailable'>('idle')
  const [segNote, setSegNote] = useState<string | null>(null)

  const hiddenVideoRef = useRef<HTMLVideoElement>(null)
  const previewCanvasRef = useRef<HTMLCanvasElement>(null)
  const previewBoxRef = useRef<HTMLDivElement>(null)
  const timelineRef = useRef<HTMLDivElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const musicInputRef = useRef<HTMLInputElement>(null)
  const pipInputRef = useRef<HTMLInputElement>(null)
  const pip2InputRef = useRef<HTMLInputElement>(null)
  const pipChromaCanvasRefs = useRef(new Map<string, HTMLCanvasElement>())
  const chromaOffscreenRef = useRef<HTMLCanvasElement | null>(null)
  const audioGraphRefs = useRef(
    new Map<
      string,
      {
        ctx: AudioContext
        source: MediaElementAudioSourceNode
        hp: BiquadFilterNode
        comp: DynamicsCompressorNode
        nrOn: boolean
      }
    >(),
  )
  // Reverse playback (round 3 §7): when the wall clock entered the reversed segment.
  const reverseRef = useRef<{ segId: string; enteredAt: number; startPos: number } | null>(null)
  // Background-removal mask cache (round 3 §8): last mask + the video time it was made for.
  const bgMaskCacheRef = useRef<{
    key: number
    mask: HTMLCanvasElement | null
    lastFetch: number
  } | null>(null)
  const bgMaskPendingRef = useRef(false)
  const musicAudioRefs = useRef(new Map<string, HTMLAudioElement>())
  const pipVideoRefs = useRef(new Map<string, HTMLVideoElement>())
  const exportCancelRef = useRef(false)
  // Transition snapshot: the previous segment's last frame, kept with
  // the index of the segment it transitions INTO.
  const transitionRef = useRef<{ frame: HTMLCanvasElement; segmentIndex: number } | null>(null)
  const lastSegIndexRef = useRef<number | null>(null)
  // Freeze playback: when the wall clock entered the frozen segment.
  const freezeRef = useRef<{ segId: string; enteredAt: number } | null>(null)
  // Voiceover recording.
  const recorderRef = useRef<MediaRecorder | null>(null)
  const recStartRef = useRef(0)
  const recTimerRef = useRef<number | null>(null)

  const fileAvailable = project ? getProjectFile(project.id) !== undefined : false
  const videoUrl = project && fileAvailable ? getProjectVideoUrl(project.id) : undefined
  const duration = project?.durationSeconds ?? videoDuration
  const total = edit ? editDuration(edit) : 0

  const setPlayhead = useCallback((t: number) => {
    playheadRef.current = t
    setPlayheadState(t)
  }, [])

  useEffect(() => {
    editRef.current = edit
  }, [edit])

  // Switching projects resets the edit (and the in-memory media).
  useEffect(() => {
    setEdit(null)
    setPlayhead(0)
    setIsPlaying(false)
    setSelection(null)
    setMusicFiles(new Map())
    setPipFiles(new Map())
    setPip2Files(new Map())
    setPip2Urls(new Map())
    setExportMessage(null)
    setDraftMessage(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId])

  // Revoke overlay media URLs when their maps are replaced.
  useEffect(() => {
    return () => {
      for (const url of musicUrls.values()) URL.revokeObjectURL(url)
      for (const url of pipUrls.values()) URL.revokeObjectURL(url)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Initialise the edit once the source duration is known: restore
  // the saved draft when it fits, else one segment = the whole video.
  useEffect(() => {
    if (!project || edit || !duration || duration <= 0) return
    const draft = loadDraft(project.id)
    if (draft) {
      const segments = draft.segments
        .map((s) => {
          // A freeze segment holds one frame: sourceStart === sourceEnd,
          // so it must not be stretched to a minimum 0.1s length.
          const frozen = (s.freezeSeconds ?? 0) > 0
          const start = Math.min(Math.max(0, s.sourceStart), duration - 0.1)
          if (frozen) return { ...s, sourceStart: start, sourceEnd: start }
          return {
            ...s,
            sourceStart: start,
            sourceEnd: Math.min(Math.max(s.sourceEnd, start + 0.1), duration),
          }
        })
        .filter((s) => s.sourceEnd > s.sourceStart || (s.freezeSeconds ?? 0) > 0)
      if (segments.length > 0) {
        setEdit({ ...draft, segments })
        return
      }
    }
    setEdit(blankEdit(duration))
  }, [project, edit, duration])

  // Measure the preview box (overlay font sizes are fractions of it).
  useEffect(() => {
    const el = previewBoxRef.current
    if (!el) return
    const update = () => setPreviewBox({ w: el.clientWidth, h: el.clientHeight })
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [edit?.ratio, projectId])

  // Capture real frames from the attached source video for the
  // filmstrip: a hidden video element seeks through the file and each
  // frame is drawn to canvas. Nothing is drawn when the source file
  // is not in this browser session.
  useEffect(() => {
    const url = project && getProjectFile(project.id) !== undefined
      ? getProjectVideoUrl(project.id)
      : undefined
    if (!url) {
      setFrames([])
      return
    }
    let cancelled = false
    const offscreen = document.createElement('video')
    offscreen.muted = true
    offscreen.preload = 'auto'
    offscreen.src = url
    const captured: string[] = []
    const fractions = FRAME_FRACTIONS
    let index = 0
    const canvas = document.createElement('canvas')
    canvas.width = 160
    canvas.height = 90
    const ctx = canvas.getContext('2d')
    const onSeeked = () => {
      if (cancelled || !ctx) return
      ctx.drawImage(offscreen, 0, 0, canvas.width, canvas.height)
      captured.push(canvas.toDataURL('image/jpeg', 0.7))
      index += 1
      if (index < fractions.length && Number.isFinite(offscreen.duration)) {
        offscreen.currentTime = offscreen.duration * fractions[index]
      } else {
        setFrames([...captured])
      }
    }
    const onLoaded = () => {
      if (cancelled || !Number.isFinite(offscreen.duration)) return
      offscreen.currentTime = offscreen.duration * fractions[0]
    }
    offscreen.addEventListener('seeked', onSeeked)
    offscreen.addEventListener('loadedmetadata', onLoaded)
    return () => {
      cancelled = true
      offscreen.removeEventListener('seeked', onSeeked)
      offscreen.removeEventListener('loadedmetadata', onLoaded)
      offscreen.src = ''
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project?.id, fileTick])

  // Size the preview canvas to the chosen ratio (720p long edge) and
  // draw the current frame.
  const drawPreview = useCallback(() => {
    const canvas = previewCanvasRef.current
    const v = hiddenVideoRef.current
    const e = editRef.current
    if (!canvas || !v || !e) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const totalDur = editDuration(e)
    if (totalDur <= 0) return
    const active = segmentAt(e, Math.min(playheadRef.current, Math.max(0, totalDur - 0.001)))
    if (!active) {
      ctx.fillStyle = '#000'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      return
    }
    const segStart = segmentTimelineStart(e, active.index)
    const posInSeg = Math.max(0, playheadRef.current - segStart)
    // Background removal (round 3 §8): when the segment has it on,
    // reuse a cached person mask (keyed by video time, ~10/s) and hand
    // it to the shared drawVideoFrame path — the frame is never blanked
    // when no mask is ready yet.
    const segForBg = active.segment
    const bgEffective: 'off' | 'cutout' | 'color' =
      (segForBg.removeBackground ?? false) && (segForBg.bgMode ?? 'off') !== 'off'
        ? (segForBg.bgMode as 'cutout' | 'color')
        : 'off'
    let bgMask: HTMLCanvasElement | null = null
    if (bgEffective !== 'off' && isSegmenterLoaded()) {
      const bgKey = Math.round(v.currentTime * 10)
      const cached = bgMaskCacheRef.current
      if (cached && cached.key === bgKey) {
        bgMask = cached.mask
      } else if (
        !bgMaskPendingRef.current &&
        performance.now() - (cached?.lastFetch ?? 0) > 100
      ) {
        bgMaskPendingRef.current = true
        const started = performance.now()
        void segmentPersonFrame(v, canvas.width, canvas.height)
          .then((mask) => {
            bgMaskCacheRef.current = { key: bgKey, mask, lastFetch: started }
            bgMaskPendingRef.current = false
            drawPreview()
          })
          .catch(() => {
            bgMaskPendingRef.current = false
          })
        if (cached) bgMask = cached.mask
      } else if (cached) {
        bgMask = cached.mask
      }
    }
    const bgOpts = {
      bgMask,
      bgMode: bgEffective,
      bgColor: segForBg.bgColor ?? '#000000',
    }
    const transition = active.segment.transition
    const inTransitionWindow =
      active.index > 0 &&
      transition &&
      transition.type !== 'none' &&
      posInSeg < transition.duration
    drawVideoFrame(
      ctx,
      v,
      active.segment,
      posInSeg,
      segmentTimelineLength(active.segment),
      canvas.width,
      canvas.height,
      inTransitionWindow && transition
        ? {
            type: transition.type,
            progress: Math.min(1, posInSeg / transition.duration),
            // A snapshot from another segment is stale: dissolve/slide
            // fall back to a fade, exactly like the export does.
            prevFrame:
              transitionRef.current?.segmentIndex === active.index
                ? transitionRef.current.frame
                : null,
          }
        : undefined,
      bgOpts,
    )
  }, [])

  useEffect(() => {
    const canvas = previewCanvasRef.current
    const v = hiddenVideoRef.current
    if (!canvas || !edit) return
    const vw = (v?.videoWidth || project?.width || 640) as number
    const vh = (v?.videoHeight || project?.height || 360) as number
    const size = outputSize(edit.ratio, 720, vw, vh)
    canvas.width = size.width
    canvas.height = size.height
    drawPreview()
  }, [edit?.ratio, videoDuration, fileTick, project?.id, drawPreview])

  // Redraw the preview frame when the edit or playhead changes while paused.
  useEffect(() => {
    if (!isPlaying) drawPreview()
  }, [edit, playhead, isPlaying, drawPreview])

  // Chroma-keyed PIPs (round 3 §3): a <canvas> replaces the <video> in
  // the preview, repainted from the PIP video element through
  // applyChromaKey. Its own rAF loop keeps the keyed preview live
  // while the video plays; when no chroma PIP exists the loop costs
  // one map scan per frame.
  useEffect(() => {
    let raf = 0
    const loop = () => {
      const e = editRef.current
      if (e) {
        const all = [...e.pips, ...(e.pips2 ?? [])]
        for (const p of all) {
          const key = p.chroma ?? DEFAULT_CHROMA_KEY
          if (!key.enabled) continue
          const video = pipVideoRefs.current.get(p.id)
          const canvas = pipChromaCanvasRefs.current.get(p.id)
          if (!video || !canvas || video.readyState < 2 || video.videoWidth <= 0) continue
          if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) {
            canvas.width = video.videoWidth
            canvas.height = video.videoHeight
          }
          let off = chromaOffscreenRef.current
          if (!off) {
            off = document.createElement('canvas')
            chromaOffscreenRef.current = off
          }
          if (off.width !== video.videoWidth || off.height !== video.videoHeight) {
            off.width = video.videoWidth
            off.height = video.videoHeight
          }
          const octx = off.getContext('2d')
          if (!octx) continue
          octx.drawImage(video, 0, 0, off.width, off.height)
          const keyed = applyChromaKey(off, key)
          const cctx = canvas.getContext('2d')
          if (!cctx) continue
          cctx.clearRect(0, 0, canvas.width, canvas.height)
          cctx.drawImage(keyed, 0, 0, canvas.width, canvas.height)
        }
      }
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [])

  // Auto captions (round 3 §9): probe once whether transcription can run here.
  useEffect(() => {
    let cancelled = false
    void isAutoCaptionsAvailable()
      .then((ok) => {
        if (!cancelled) setCapAvailable(ok)
      })
      .catch(() => {
        if (!cancelled) setCapAvailable(false)
      })
    return () => {
      cancelled = true
    }
  }, [])

  const pauseOverlayMedia = useCallback(() => {
    for (const el of musicAudioRefs.current.values()) el.pause()
    for (const el of pipVideoRefs.current.values()) el.pause()
  }, [])

  /** Keep music + PIP elements in sync with the timeline position. */
  const syncOverlayMedia = useCallback((t: number) => {
    const e = editRef.current
    if (!e) return
    for (const track of e.music) {
      const el = musicAudioRefs.current.get(track.id)
      if (!el) continue
      const inside = t >= track.start && t < track.start + track.duration
      if (inside) {
        // Voice effect (round 3 §12): the element plays rate× faster
        // with pitch following, so seek by the rate-scaled position.
        const rate = voiceRate(track)
        if (el.playbackRate !== rate) el.playbackRate = rate
        el.preservesPitch = false
        ensureNoiseGraph(track.id, el, track.noiseReduction ?? false)
        const want = track.sourceOffset + (t - track.start) * rate
        const vol = track.volume * musicFadeFactor(track, t - track.start)
        if (el.paused) {
          if (Math.abs(el.currentTime - want) > 0.3) el.currentTime = want
          el.volume = vol
          void el.play().catch(() => undefined)
        } else {
          el.volume = vol
          if (Math.abs(el.currentTime - want) > 0.4) {
            el.currentTime = want
          }
        }
      } else if (!el.paused) {
        el.pause()
      }
    }
    for (const pip of [...e.pips, ...(e.pips2 ?? [])]) {
      const el = pipVideoRefs.current.get(pip.id)
      if (!el) continue
      const inside = t >= pip.start && t < pip.start + pip.duration
      if (inside) {
        const want = t - pip.start
        if (el.paused) {
          if (Math.abs(el.currentTime - want) > 0.3) el.currentTime = want
          void el.play().catch(() => undefined)
        } else if (Math.abs(el.currentTime - want) > 0.4) {
          el.currentTime = want
        }
      } else if (!el.paused) {
        el.pause()
      }
    }
  }, [])

  // Playback engine: the playhead is driven by the video clock, so
  // picture and timeline never drift apart. Segment changes seek the
  // video to the next piece and apply its speed / volume. Frozen
  // segments hold one frame while the playhead advances on the wall
  // clock; transitions capture the previous segment's last frame
  // BEFORE the video is seeked to the next piece.
  useEffect(() => {
    if (!isPlaying) return
    let raf = 0
    const finish = (v: HTMLVideoElement, totalDur: number) => {
      setPlayhead(totalDur)
      setIsPlaying(false)
      v.pause()
      pauseOverlayMedia()
    }
    const tick = () => {
      const v = hiddenVideoRef.current
      const e = editRef.current
      if (!v || !e) return
      const totalDur = editDuration(e)
      const ph = playheadRef.current
      const active = segmentAt(e, Math.min(ph, Math.max(0, totalDur - 0.001)))
      if (!active) {
        finish(v, totalDur)
        return
      }
      const seg = active.segment
      const segStart = segmentTimelineStart(e, active.index)
      const posInSeg = Math.max(0, ph - segStart)
      // Segment change: snapshot the outgoing frame first — the video
      // is still showing the previous segment's last frame here.
      if (active.index !== lastSegIndexRef.current) {
        const prevIdx = lastSegIndexRef.current
        lastSegIndexRef.current = active.index
        freezeRef.current = null
        reverseRef.current = null
        if (prevIdx !== null && active.index > 0) {
          const frame = captureVideoFrame(v, e.segments[prevIdx])
          transitionRef.current = frame
            ? { frame, segmentIndex: active.index }
            : null
        } else {
          transitionRef.current = null
        }
      }
      if (isFrozenSegment(seg)) {
        if (!v.paused) v.pause()
        if (!freezeRef.current || freezeRef.current.segId !== seg.id) {
          if (Math.abs(v.currentTime - seg.sourceStart) > 0.05) {
            v.currentTime = seg.sourceStart
          }
          freezeRef.current = { segId: seg.id, enteredAt: performance.now() }
        }
        const len = segmentTimelineLength(seg)
        const elapsed = (performance.now() - freezeRef.current.enteredAt) / 1000
        if (elapsed >= len) {
          const nextStart = segStart + len
          if (nextStart >= totalDur - 0.02) {
            finish(v, totalDur)
            return
          }
          setPlayhead(nextStart)
          drawPreview()
          syncOverlayMedia(nextStart)
          raf = requestAnimationFrame(tick)
          return
        }
        const next = segStart + elapsed
        if (Math.abs(next - playheadRef.current) >= 0.01) setPlayhead(next)
        drawPreview()
        syncOverlayMedia(next)
        raf = requestAnimationFrame(tick)
        return
      }
      freezeRef.current = null
      // Reversed segment (round 3 §7): the video stays paused and
      // steps backwards by wall-clock time — segmentSourceAt mirrors
      // the source time, so advancing posInSeg moves the frame
      // backwards. The piece is muted: audio reversal is not supported.
      if (seg.reversed) {
        if (!v.paused) v.pause()
        v.volume = 0
        if (!reverseRef.current || reverseRef.current.segId !== seg.id) {
          reverseRef.current = {
            segId: seg.id,
            enteredAt: performance.now(),
            startPos: posInSeg,
          }
        }
        const revLen = segmentTimelineLength(seg)
        const revElapsed = (performance.now() - reverseRef.current.enteredAt) / 1000
        const revPos = reverseRef.current.startPos + revElapsed
        if (revPos >= revLen) {
          const nextStart = segStart + revLen
          if (nextStart >= totalDur - 0.02) {
            finish(v, totalDur)
            return
          }
          setPlayhead(nextStart)
          drawPreview()
          syncOverlayMedia(nextStart)
          raf = requestAnimationFrame(tick)
          return
        }
        const wantSource = segmentSourceAt(seg, revPos)
        if (Math.abs(v.currentTime - wantSource) > 0.03) v.currentTime = wantSource
        if (Math.abs(revPos - posInSeg) >= 0.01) setPlayhead(segStart + revPos)
        // While the video is seeking the last frame stays on screen.
        if (!v.seeking) drawPreview()
        syncOverlayMedia(segStart + revPos)
        raf = requestAnimationFrame(tick)
        return
      }
      reverseRef.current = null
      const rate = segmentSpeedAt(seg, posInSeg)
      const mapped = segmentSourceAt(seg, posInSeg)
      if (v.paused) {
        v.playbackRate = rate
        v.volume = seg.volume
        void v.play().catch(() => undefined)
      } else {
        if (rate > 0 && v.playbackRate !== rate) v.playbackRate = rate
        if (Math.abs(v.currentTime - mapped) > 0.35) {
          v.currentTime = mapped
        }
      }
      const next =
        segStart +
        segmentPosFromSource(seg, Math.max(0, v.currentTime - seg.sourceStart))
      if (next >= totalDur - 0.02) {
        finish(v, totalDur)
        return
      }
      if (Math.abs(next - playheadRef.current) >= 0.04) setPlayhead(next)
      drawPreview()
      syncOverlayMedia(next)
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPlaying])

  const patchEdit = useCallback((fn: (prev: EditorEdit) => EditorEdit) => {
    setEdit((prev) => (prev ? fn(prev) : prev))
  }, [])

  const seekTo = useCallback(
    (t: number) => {
      const e = editRef.current
      const v = hiddenVideoRef.current
      if (!e || !v) return
      const totalDur = editDuration(e)
      const clamped = Math.min(Math.max(0, t), totalDur)
      setPlayhead(clamped)
      const active = segmentAt(e, Math.min(clamped, Math.max(0, totalDur - 0.001)))
      if (active) {
        const posInSeg = Math.max(0, clamped - segmentTimelineStart(e, active.index))
        const mapped = segmentSourceAt(active.segment, posInSeg)
        const rate = segmentSpeedAt(active.segment, posInSeg)
        if (rate > 0) v.playbackRate = rate
        v.volume = active.segment.reversed ? 0 : active.segment.volume
        if (Math.abs(v.currentTime - mapped) > 0.05) v.currentTime = mapped
        // A manual seek invalidates any transition snapshot.
        lastSegIndexRef.current = active.index
        transitionRef.current = null
        freezeRef.current = null
        reverseRef.current = null
        drawPreview()
      }
      if (!isPlaying) pauseOverlayMedia()
    },
    [drawPreview, isPlaying, pauseOverlayMedia, setPlayhead],
  )

  const togglePlay = () => {
    const v = hiddenVideoRef.current
    const e = editRef.current
    if (!v || !e) return
    if (isPlaying) {
      v.pause()
      setIsPlaying(false)
      pauseOverlayMedia()
      return
    }
    const totalDur = editDuration(e)
    if (playheadRef.current >= totalDur - 0.05) setPlayhead(0)
    const active = segmentAt(e, Math.min(playheadRef.current, Math.max(0, totalDur - 0.001)))
    if (!active) return
    const segStart = segmentTimelineStart(e, active.index)
    const posInSeg = Math.max(0, playheadRef.current - segStart)
    const rate = segmentSpeedAt(active.segment, posInSeg)
    v.currentTime = segmentSourceAt(active.segment, posInSeg)
    if (rate > 0) v.playbackRate = rate
    v.volume = active.segment.reversed ? 0 : active.segment.volume
    lastSegIndexRef.current = active.index
    transitionRef.current = null
    freezeRef.current = null
    reverseRef.current = null
    // A frozen or reversed segment holds its frame(s) while the tick
    // advances the playhead on the wall clock, so the video itself
    // stays paused.
    if (!isFrozenSegment(active.segment) && !active.segment.reversed) {
      void v.play().catch(() => undefined)
    }
    setIsPlaying(true)
  }

  const selectedSegment =
    edit && selection?.kind === 'segment'
      ? edit.segments.find((s) => s.id === selection.id)
      : undefined
  const selectedText =
    edit && selection?.kind === 'text'
      ? edit.texts.find((t) => t.id === selection.id)
      : undefined
  const selectedSticker =
    edit && selection?.kind === 'sticker'
      ? edit.stickers.find((s) => s.id === selection.id)
      : undefined
  const selectedPip =
    edit && selection?.kind === 'pip'
      ? edit.pips.find((p) => p.id === selection.id)
      : undefined
  const selectedPip2 =
    edit && selection?.kind === 'pip2'
      ? (edit.pips2 ?? []).find((p) => p.id === selection.id)
      : undefined
  /** The selected PIP, whichever overlay track it is on. */
  const selectedPipAny = selectedPip ?? selectedPip2
  const selectedSegmentIndex =
    edit && selection?.kind === 'segment'
      ? edit.segments.findIndex((s) => s.id === selection.id)
      : -1
  const selectedSegmentStart =
    selectedSegmentIndex >= 0 && edit
      ? segmentTimelineStart(edit, selectedSegmentIndex)
      : 0
  const selectedSegmentLength = selectedSegment
    ? segmentTimelineLength(selectedSegment)
    : 0
  const selectedColor = selectedSegment?.color ?? DEFAULT_COLOR_ADJUST
  const playheadInsideSelected =
    !!selectedSegment &&
    playhead >= selectedSegmentStart &&
    playhead < selectedSegmentStart + selectedSegmentLength

  function splitAtPlayhead() {
    const e = editRef.current
    if (!e) return
    const totalDur = editDuration(e)
    const active = segmentAt(e, Math.min(playheadRef.current, Math.max(0, totalDur - 0.001)))
    if (!active) return
    const seg = active.segment
    if (isFrozenSegment(seg)) {
      setNotice('This piece is a freeze frame — split is not available on a frozen piece.')
      return
    }
    const cutSource = segmentSourceAt(
      seg,
      Math.max(0, playheadRef.current - segmentTimelineStart(e, active.index)),
    )
    if (cutSource - seg.sourceStart < 0.3 || seg.sourceEnd - cutSource < 0.3) {
      setNotice('Move the playhead a little away from the edge to split here.')
      return
    }
    const second: (typeof e.segments)[number] = {
      ...seg,
      id: newId(),
      sourceStart: cutSource,
      transition: { type: 'none', duration: 0.5 },
    }
    const first: (typeof e.segments)[number] = { ...seg, sourceEnd: cutSource }
    patchEdit((prev) =>
      pruneZeroLengthSegments({
        ...prev,
        segments: prev.segments.flatMap((s) => (s.id === seg.id ? [first, second] : [s])),
      }),
    )
    setSelection({ kind: 'segment', id: second.id })
    setNotice(null)
  }

  /** Freeze frame: split the selected piece at the playhead and insert
   * a freeze segment (one held frame) between the two halves. A freeze
   * is an INSERT — freezeSeconds is never set on a normal piece. */
  function freezeAtPlayhead() {
    const e = editRef.current
    if (!e || !selectedSegment) return
    if (isFrozenSegment(selectedSegment)) return
    if (!playheadInsideSelected) {
      setNotice('Move the playhead inside the selected piece to freeze a frame there.')
      return
    }
    const cutSource = segmentSourceAt(
      selectedSegment,
      Math.max(0, playheadRef.current - selectedSegmentStart),
    )
    if (
      cutSource - selectedSegment.sourceStart < 0.3 ||
      selectedSegment.sourceEnd - cutSource < 0.3
    ) {
      setNotice('Move the playhead a little away from the edge to freeze a frame here.')
      return
    }
    const first: VideoSegment = { ...selectedSegment, sourceEnd: cutSource }
    const freezeSeg: VideoSegment = {
      ...selectedSegment,
      id: newId(),
      sourceStart: cutSource,
      sourceEnd: cutSource,
      freezeSeconds: 1,
      speedCurve: 'constant',
      transition: { type: 'none', duration: 0.5 },
    }
    const second: VideoSegment = {
      ...selectedSegment,
      id: newId(),
      sourceStart: cutSource,
      transition: { type: 'none', duration: 0.5 },
    }
    patchEdit((prev) =>
      pruneZeroLengthSegments({
        ...prev,
        segments: prev.segments.flatMap((s) =>
          s.id === selectedSegment.id ? [first, freezeSeg, second] : [s],
        ),
      }),
    )
    setSelection({ kind: 'segment', id: freezeSeg.id })
    setNotice(null)
  }

  /** Detach the selected piece's audio onto the Audio track: the
   * piece itself is muted and its sound keeps playing from the
   * detached track (backed by the project video file). */
  function extractAudio() {
    const e = editRef.current
    if (!e || !selectedSegment || selectedSegmentIndex < 0) return
    const start = segmentTimelineStart(e, selectedSegmentIndex)
    const len = segmentTimelineLength(selectedSegment)
    const track: MusicTrack = {
      id: newId(),
      name: `${project?.title ?? 'Video'} audio`,
      start,
      duration: len,
      sourceOffset: selectedSegment.sourceStart,
      volume: selectedSegment.volume,
      kind: 'detached',
      fadeIn: 0,
      fadeOut: 0,
      voiceEffect: 'none',
      noiseReduction: false,
    }
    patchEdit((prev) => ({
      ...prev,
      music: [...prev.music, track],
      segments: prev.segments.map((s) =>
        s.id === selectedSegment.id ? { ...s, volume: 0 } : s,
      ),
    }))
    setSelection({ kind: 'music', id: track.id })
    setExtractNote(
      `Audio from this piece is now on the Audio track as “${track.name}” — the piece itself is muted.`,
    )
  }

  function deleteSelectedSegment() {
    const e = editRef.current
    if (!e || !selectedSegment) return
    if (e.segments.length <= 1) {
      setNotice('Keep at least one piece of the video — trim it instead of deleting it.')
      return
    }
    patchEdit((prev) => ({
      ...prev,
      segments: prev.segments.filter((s) => s.id !== selectedSegment.id),
    }))
    setSelection(null)
    setPlayhead(Math.min(playheadRef.current, Math.max(0, editDuration(e) - 0.1)))
  }

  function duplicateSelectedSegment() {
    if (!selectedSegment) return
    const copy = { ...selectedSegment, id: newId() }
    patchEdit((prev) => ({
      ...prev,
      segments: prev.segments.flatMap((s) => (s.id === selectedSegment.id ? [s, copy] : [s])),
    }))
    setSelection({ kind: 'segment', id: copy.id })
  }

  function patchSelectedSegment(patch: Partial<VideoSegment>) {
    if (!selectedSegment) return
    patchEdit((prev) => ({
      ...prev,
      segments: prev.segments.map((s) => (s.id === selectedSegment.id ? { ...s, ...patch } : s)),
    }))
  }

  function patchColor(patch: Partial<ColorAdjust>) {
    if (!selectedSegment) return
    patchEdit((prev) => ({
      ...prev,
      segments: prev.segments.map((s) =>
        s.id === selectedSegment.id
          ? { ...s, color: { ...(s.color ?? DEFAULT_COLOR_ADJUST), ...patch } }
          : s,
      ),
    }))
  }

  /** Patch the selected PIP, whichever overlay track it is on. */
  function patchSelectedPip(patch: Partial<PipOverlay>) {
    if (!selectedPipAny) return
    const id = selectedPipAny.id
    patchEdit((prev) => ({
      ...prev,
      pips: prev.pips.map((p) => (p.id === id ? { ...p, ...patch } : p)),
      pips2: (prev.pips2 ?? []).map((p) => (p.id === id ? { ...p, ...patch } : p)),
    }))
  }

  /** Playback rate for a music track's voice effect (round 3 §12). */
  function voiceRate(track: MusicTrack): number {
    return VOICE_EFFECTS.find((v) => v.id === (track.voiceEffect ?? 'none'))?.rate ?? 1
  }

  /** Noise reduction (round 3 §12): route a track's audio through a
   * 120 Hz high-pass + compressor when enabled, straight to the
   * speakers when off. Built lazily, once per element — a media
   * element can only have one MediaElementSource. Any failure leaves
   * the <audio> element playing exactly as before. */
  function ensureNoiseGraph(trackId: string, el: HTMLAudioElement, enabled: boolean) {
    try {
      let g = audioGraphRefs.current.get(trackId)
      if (!g) {
        const Ctx =
          window.AudioContext ??
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
        if (!Ctx) return
        const ctx = new Ctx()
        const source = ctx.createMediaElementSource(el)
        const hp = ctx.createBiquadFilter()
        hp.type = 'highpass'
        hp.frequency.value = 120
        const comp = ctx.createDynamicsCompressor()
        source.connect(ctx.destination)
        g = { ctx, source, hp, comp, nrOn: false }
        audioGraphRefs.current.set(trackId, g)
      }
      if (enabled && !g.nrOn) {
        try {
          g.source.disconnect()
        } catch {
          // Already disconnected.
        }
        g.source.connect(g.hp)
        g.hp.connect(g.comp)
        g.comp.connect(g.ctx.destination)
        g.nrOn = true
      } else if (!enabled && g.nrOn) {
        try {
          g.source.disconnect()
        } catch {
          // Already disconnected.
        }
        g.source.connect(g.ctx.destination)
        g.nrOn = false
      }
      if (enabled && g.ctx.state === 'suspended') {
        void g.ctx.resume().catch(() => undefined)
      }
    } catch {
      // No Web Audio graph — the <audio> element keeps playing as before.
    }
  }

  /** Background removal toggle (round 3 §8/§10): the first enable
   * loads the segmentation model (download on first use); the toggle
   * stays disabled with an honest note while it loads or when it
   * cannot load. Turning it off never unloads the model. */
  async function toggleBackgroundRemoval() {
    if (!selectedSegment) return
    if (selectedSegment.removeBackground) {
      patchSelectedSegment({ removeBackground: false })
      return
    }
    if (segState === 'loading') return
    if (segState === 'ready' || isSegmenterLoaded()) {
      setSegState('ready')
      patchSelectedSegment({
        removeBackground: true,
        bgMode: selectedSegment.bgMode && selectedSegment.bgMode !== 'off' ? selectedSegment.bgMode : 'cutout',
      })
      return
    }
    setSegState('loading')
    setSegNote('Loading background-removal model… (first use downloads it)')
    try {
      await loadSegmenter((note) => setSegNote(note))
      if (isSegmenterLoaded()) {
        setSegState('ready')
        setSegNote(null)
        patchSelectedSegment({
          removeBackground: true,
          bgMode: selectedSegment.bgMode && selectedSegment.bgMode !== 'off' ? selectedSegment.bgMode : 'cutout',
        })
      } else {
        setSegState('unavailable')
        setSegNote(
          'Background removal is not available in this browser — the segmentation model could not be loaded.',
        )
      }
    } catch (err) {
      setSegState('unavailable')
      setSegNote(
        `Background removal is not available: ${
          err instanceof Error ? err.message : 'the segmentation model could not be loaded.'
        }`,
      )
    }
  }

  /** Auto captions (round 3 §9): transcribe the source video in the
   * browser and add one bottom-centre caption per phrase. On failure
   * nothing is added and the error is shown. No fake captions ever. */
  async function runAutoCaptions() {
    const sourceFile = project ? getProjectFile(project.id) : undefined
    if (!sourceFile || capRunning) return
    setCapRunning(true)
    setCapNote('Loading caption model…')
    try {
      const segments = await transcribeVideoFile(sourceFile, (p) => {
        setCapNote(`${p.note} — ${Math.round(p.percent)}%`)
      })
      if (segments.length === 0) {
        setCapNote('No speech found in this video — no captions added.')
        return
      }
      const overlays: TextOverlay[] = segments.map((s) => {
        const start = Math.min(Math.max(0, s.start), Math.max(0, total - 0.5))
        return {
          id: newId(),
          text: s.text,
          start,
          duration: Math.min(Math.max(0.5, s.end - s.start), Math.max(0.5, total - start)),
          x: 0.5,
          y: 0.82,
          size: 0.055,
          color: '#ffffff',
          bold: true,
          animation: 'none',
          style: 'bar',
          blend: 'normal',
          keyframes: [],
          font: 'system',
          mask: 'none',
        }
      })
      patchEdit((prev) => ({ ...prev, texts: [...prev.texts, ...overlays] }))
      setCapNote(
        `Added ${overlays.length} auto caption${overlays.length === 1 ? '' : 's'} from the video's speech.`,
      )
    } catch (err) {
      setCapNote(
        `Auto captions failed: ${
          err instanceof Error ? err.message : 'could not transcribe this video.'
        }`,
      )
    } finally {
      setCapRunning(false)
    }
  }

  function addText() {
    const text = newText.trim()
    if (!text || !edit) return
    const overlay: TextOverlay = {
      id: newId(),
      text,
      start: Math.min(playheadRef.current, Math.max(0, total - 3)),
      duration: Math.min(3, Math.max(0.5, total - Math.min(playheadRef.current, Math.max(0, total - 3)))),
      x: 0.5,
      y: 0.82,
      size: 0.07,
      color: '#ffffff',
      bold: true,
      animation: 'none',
      style: 'plain',
      blend: 'normal',
      keyframes: [],
      font: 'system',
      mask: 'none',
    }
    patchEdit((prev) => ({ ...prev, texts: [...prev.texts, overlay] }))
    setSelection({ kind: 'text', id: overlay.id })
    setTool('text')
    setNewText('')
  }

  function patchSelectedText(patch: Partial<TextOverlay>) {
    if (!selectedText) return
    patchEdit((prev) => ({
      ...prev,
      texts: prev.texts.map((t) => (t.id === selectedText.id ? { ...t, ...patch } : t)),
    }))
  }

  function addSticker(glyph: string) {
    if (!edit) return
    const overlay: StickerOverlay = {
      id: newId(),
      glyph,
      start: Math.min(playheadRef.current, Math.max(0, total - 3)),
      duration: Math.min(3, Math.max(0.5, total - Math.min(playheadRef.current, Math.max(0, total - 3)))),
      x: 0.5,
      y: 0.35,
      scale: 1,
      opacity: 1,
      blend: 'normal',
      keyframes: [],
      mask: 'none',
    }
    patchEdit((prev) => ({ ...prev, stickers: [...prev.stickers, overlay] }))
    setSelection({ kind: 'sticker', id: overlay.id })
  }

  function patchSelectedSticker(patch: Partial<StickerOverlay>) {
    if (!selectedSticker) return
    patchEdit((prev) => ({
      ...prev,
      stickers: prev.stickers.map((s) => (s.id === selectedSticker.id ? { ...s, ...patch } : s)),
    }))
  }

  /** Snapshot the selected overlay's current visual state as a
   * keyframe at the playhead (t = playhead position inside the
   * overlay, 0..1). A keyframe already at that time is replaced. */
  function addKeyframe(kind: 'text' | 'sticker') {
    if (kind === 'text' && selectedText) {
      const local = Math.max(0, playheadRef.current - selectedText.start)
      const t = Math.min(1, Math.max(0, local / Math.max(0.1, selectedText.duration)))
      const vs = textVisualState(selectedText, local)
      const kf: OverlayKeyframe = { t, x: vs.x, y: vs.y, scale: vs.scale, opacity: vs.opacity }
      const kfs = [...(selectedText.keyframes ?? [])]
      const existing = kfs.findIndex((k) => Math.abs(k.t - t) < 0.02)
      if (existing >= 0) kfs[existing] = kf
      else kfs.push(kf)
      kfs.sort((a, b) => a.t - b.t)
      patchSelectedText({ keyframes: kfs })
    } else if (kind === 'sticker' && selectedSticker) {
      const local = Math.max(0, playheadRef.current - selectedSticker.start)
      const t = Math.min(1, Math.max(0, local / Math.max(0.1, selectedSticker.duration)))
      const vs = stickerVisualState(selectedSticker, local)
      const kf: OverlayKeyframe = { t, x: vs.x, y: vs.y, scale: vs.scale, opacity: vs.opacity }
      const kfs = [...(selectedSticker.keyframes ?? [])]
      const existing = kfs.findIndex((k) => Math.abs(k.t - t) < 0.02)
      if (existing >= 0) kfs[existing] = kf
      else kfs.push(kf)
      kfs.sort((a, b) => a.t - b.t)
      patchSelectedSticker({ keyframes: kfs })
    }
  }

  function deleteKeyframe(kind: 'text' | 'sticker', index: number) {
    if (kind === 'text' && selectedText) {
      patchSelectedText({
        keyframes: (selectedText.keyframes ?? []).filter((_, i) => i !== index),
      })
    } else if (kind === 'sticker' && selectedSticker) {
      patchSelectedSticker({
        keyframes: (selectedSticker.keyframes ?? []).filter((_, i) => i !== index),
      })
    }
  }

  function deleteSelectedOverlay() {
    if (!selection) return
    if (selection.kind === 'text') {
      patchEdit((prev) => ({ ...prev, texts: prev.texts.filter((t) => t.id !== selection.id) }))
    } else if (selection.kind === 'sticker') {
      patchEdit((prev) => ({ ...prev, stickers: prev.stickers.filter((s) => s.id !== selection.id) }))
    } else if (selection.kind === 'pip') {
      const id = selection.id
      patchEdit((prev) => ({ ...prev, pips: prev.pips.filter((p) => p.id !== id) }))
      setPipFiles((prev) => {
        const next = new Map(prev)
        next.delete(id)
        return next
      })
      setPipUrls((prev) => {
        const next = new Map(prev)
        const url = next.get(id)
        if (url) URL.revokeObjectURL(url)
        next.delete(id)
        return next
      })
    } else if (selection.kind === 'pip2') {
      const id = selection.id
      patchEdit((prev) => ({ ...prev, pips2: (prev.pips2 ?? []).filter((p) => p.id !== id) }))
      setPip2Files((prev) => {
        const next = new Map(prev)
        next.delete(id)
        return next
      })
      setPip2Urls((prev) => {
        const next = new Map(prev)
        const url = next.get(id)
        if (url) URL.revokeObjectURL(url)
        next.delete(id)
        return next
      })
    } else if (selection.kind === 'music') {
      const id = selection.id
      patchEdit((prev) => ({ ...prev, music: prev.music.filter((m) => m.id !== id) }))
      const g = audioGraphRefs.current.get(id)
      if (g) {
        try {
          g.source.disconnect()
        } catch {
          // Already disconnected.
        }
        audioGraphRefs.current.delete(id)
      }
      setMusicFiles((prev) => {
        const next = new Map(prev)
        next.delete(id)
        return next
      })
      setMusicUrls((prev) => {
        const next = new Map(prev)
        const url = next.get(id)
        if (url) URL.revokeObjectURL(url)
        next.delete(id)
        return next
      })
    }
    setSelection(null)
  }

  /** Add any audio file as a timeline track (upload, library
   * download or voiceover recording all land here). */
  function addMusicTrackFile(
    file: File,
    opts?: { kind?: MusicKind; name?: string; start?: number; duration?: number },
  ) {
    if (!edit) return
    const id = newId()
    const url = URL.createObjectURL(file)
    setMusicFiles((prev) => new Map(prev).set(id, file))
    setMusicUrls((prev) => new Map(prev).set(id, url))
    const start = Math.min(opts?.start ?? 0, Math.max(0, total - 0.5))
    const wanted = opts?.duration ?? total
    const track: MusicTrack = {
      id,
      name: opts?.name ?? file.name.replace(/\.[^.]+$/, ''),
      start,
      duration: Math.min(wanted, Math.max(0.5, total - start)),
      sourceOffset: 0,
      volume: 0.6,
      kind: opts?.kind ?? 'music',
      fadeIn: 0,
      fadeOut: 0,
      voiceEffect: 'none',
      noiseReduction: false,
    }
    patchEdit((prev) => ({ ...prev, music: [...prev.music, track] }))
    setSelection({ kind: 'music', id })
  }

  function addMusicFile(file: File | undefined) {
    if (!file) return
    addMusicTrackFile(file)
  }

  /** Library music search (Openverse, via the media library). */
  async function searchLibrary() {
    const q = musicQuery.trim()
    if (!q || musicSearching) return
    setMusicSearching(true)
    setMusicError(null)
    const res = await searchMusicTracks(q)
    if (res.ok) {
      setMusicResults(res.items.slice(0, 8))
      if (res.items.length === 0) setMusicError('No tracks found — try a different search.')
    } else {
      setMusicResults([])
      setMusicError(res.error)
    }
    setMusicSearching(false)
  }

  /** Download a library track in the browser and add it to the timeline. */
  async function addLibraryTrack(item: MusicTrackItem) {
    if (addingLibraryId) return
    setAddingLibraryId(item.id)
    setMusicError(null)
    try {
      const res = await fetch(item.audio_url)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const blob = await res.blob()
      if (blob.size === 0) throw new Error('empty file')
      const ext =
        blob.type === 'audio/mpeg'
          ? 'mp3'
          : blob.type === 'audio/wav' || blob.type === 'audio/x-wav'
            ? 'wav'
            : blob.type === 'audio/ogg'
              ? 'ogg'
              : 'audio'
      const safeName = item.title.replace(/[^\w\- ]+/g, '').trim() || 'track'
      const file = new File([blob], `${safeName}.${ext}`, { type: blob.type || 'audio/mpeg' })
      addMusicTrackFile(file, {
        kind: 'music',
        name: item.title,
        start: playheadRef.current,
        duration: item.duration_seconds ?? undefined,
      })
    } catch {
      setMusicError(
        'Could not download this track in the browser — try uploading the audio file instead.',
      )
    } finally {
      setAddingLibraryId(null)
    }
  }

  /** Record a voiceover from the microphone and add it at the playhead. */
  async function startVoiceover() {
    if (recording) return
    setVoiceoverError(null)
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    } catch (err) {
      const denied =
        err instanceof DOMException &&
        (err.name === 'NotAllowedError' || err.name === 'SecurityError')
      setVoiceoverError(
        denied
          ? 'Microphone permission denied — allow microphone access in the browser to record a voiceover.'
          : 'Could not start the microphone — check that a microphone is available and try again.',
      )
      return
    }
    const chunks: Blob[] = []
    const rec = new MediaRecorder(stream)
    rec.ondataavailable = (ev) => {
      if (ev.data.size > 0) chunks.push(ev.data)
    }
    rec.onstop = () => {
      stream.getTracks().forEach((t) => t.stop())
      const blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' })
      if (blob.size === 0) {
        setVoiceoverError('The recording came back empty — try again.')
        return
      }
      const file = new File([blob], 'voiceover.webm', { type: blob.type })
      const url = URL.createObjectURL(file)
      const audio = new Audio(url)
      const addIt = (dur?: number) => {
        addMusicTrackFile(file, {
          kind: 'voiceover',
          name: 'Voiceover',
          start: playheadRef.current,
          duration: dur,
        })
        URL.revokeObjectURL(url)
      }
      audio.onloadedmetadata = () => {
        addIt(Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : undefined)
      }
      audio.onerror = () => addIt(undefined)
    }
    rec.start()
    recorderRef.current = rec
    recStartRef.current = Date.now()
    setRecElapsed(0)
    setRecording(true)
    recTimerRef.current = window.setInterval(
      () => setRecElapsed((Date.now() - recStartRef.current) / 1000),
      250,
    )
  }

  function stopVoiceover() {
    if (recTimerRef.current !== null) {
      window.clearInterval(recTimerRef.current)
      recTimerRef.current = null
    }
    setRecording(false)
    const rec = recorderRef.current
    recorderRef.current = null
    if (rec && rec.state !== 'inactive') rec.stop()
  }

  function addPipFile(file: File | undefined, track: 'pips' | 'pips2' = 'pips') {
    if (!file || !edit) return
    const id = newId()
    const url = URL.createObjectURL(file)
    if (track === 'pips2') {
      setPip2Files((prev) => new Map(prev).set(id, file))
      setPip2Urls((prev) => new Map(prev).set(id, url))
    } else {
      setPipFiles((prev) => new Map(prev).set(id, file))
      setPipUrls((prev) => new Map(prev).set(id, url))
    }
    const overlay: PipOverlay = {
      id,
      start: Math.min(playheadRef.current, Math.max(0, total - 3)),
      duration: Math.min(3, Math.max(0.5, total - Math.min(playheadRef.current, Math.max(0, total - 3)))),
      x: 0.62,
      y: 0.05,
      w: 0.32,
      opacity: 1,
      blend: 'normal',
      mask: 'none',
      chroma: DEFAULT_CHROMA_KEY,
    }
    patchEdit((prev) =>
      track === 'pips2'
        ? { ...prev, pips2: [...(prev.pips2 ?? []), overlay] }
        : { ...prev, pips: [...prev.pips, overlay] },
    )
    setSelection({ kind: track === 'pips2' ? 'pip2' : 'pip', id })
    setTool('pip')
  }

  function saveDraftEdit() {
    if (!project || !edit) return
    saveDraft(project.id, edit)
    const first = edit.segments[0]
    const last = edit.segments[edit.segments.length - 1]
    updateProject(project.id, {
      trimStartSeconds: first.sourceStart,
      trimEndSeconds: last.sourceEnd,
    })
    setDraftMessage(
      `Draft saved in this browser — ${edit.segments.length} video piece${edit.segments.length === 1 ? '' : 's'}, ${edit.texts.length} text, ${edit.stickers.length} stickers, ${edit.pips.length + (edit.pips2 ?? []).length} picture-in-picture, ${edit.music.length} music.`,
    )
  }

  async function exportEdit() {
    const sourceFile = project ? getProjectFile(project.id) : undefined
    if (!project || !sourceFile || !edit || exporting) return
    exportCancelRef.current = false
    setExporting(true)
    setExportProgress(0)
    setExportMessage(null)
    setNotice(null)
    const result = await renderEditorExport({
      sourceFile,
      edit,
      quality,
      musicFiles,
      pipFiles,
      pip2Files,
      onProgress: (elapsed, totalSeconds) =>
        setExportProgress(totalSeconds > 0 ? elapsed / totalSeconds : 0),
      isCancelled: () => exportCancelRef.current,
    })
    setExporting(false)
    if (result.ok) {
      const url = URL.createObjectURL(result.blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `magician-clipper-edit.${result.container === 'mp4' ? 'mp4' : 'webm'}`
      document.body.appendChild(a)
      a.click()
      a.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 5000)
      setExportMessage(
        `Export ready — ${result.container === 'mp4' ? 'MP4' : 'WebM'} downloaded ` +
          `(${result.seconds.toFixed(0)}s, ${(result.blob.size / 1048576).toFixed(1)} MB). ` +
          `This browser records ${result.container === 'mp4' ? 'MP4' : 'WebM'}; the picture, text, stickers and music are all burned in.`,
      )
    } else if (result.cancelled) {
      setExportMessage('Export cancelled — nothing was downloaded.')
    } else {
      setExportMessage(`Export failed: ${result.error}`)
    }
  }

  const handleReselect = (file: File | undefined) => {
    if (!file || !project) return
    setProjectFile(project.id, file)
    setFileTick((t) => t + 1)
    setPlayhead(0)
  }

  /** Drag a text / sticker / PIP overlay around the preview. */
  const onOverlayPointerDown = (
    kind: 'text' | 'sticker' | 'pip' | 'pip2',
    id: string,
    e: React.PointerEvent,
  ) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return
    e.preventDefault()
    e.stopPropagation()
    const box = previewBoxRef.current
    const current = editRef.current
    if (!box || !current) return
    const rect = box.getBoundingClientRect()
    const startX = e.clientX
    const startY = e.clientY
    const orig =
      kind === 'text'
        ? current.texts.find((t) => t.id === id)
        : kind === 'sticker'
          ? current.stickers.find((s) => s.id === id)
          : kind === 'pip'
            ? current.pips.find((p) => p.id === id)
            : (current.pips2 ?? []).find((p) => p.id === id)
    if (!orig) return
    const origX = orig.x
    const origY = orig.y
    // Keyframes: dragging near a keyframe's time moves that keyframe,
    // otherwise the overlay's base position moves.
    const origKeyframes =
      kind === 'text' || kind === 'sticker'
        ? ((orig as TextOverlay | StickerOverlay).keyframes ?? [])
        : []
    const t01 =
      kind === 'text' || kind === 'sticker'
        ? Math.min(
            1,
            Math.max(0, (playheadRef.current - orig.start) / Math.max(0.1, orig.duration)),
          )
        : 0
    let nearestKf = -1
    let nearestDist = Infinity
    origKeyframes.forEach((kf, i) => {
      const d = Math.abs(kf.t - t01)
      if (d < nearestDist) {
        nearestDist = d
        nearestKf = i
      }
    })
    const dragKfIndex = nearestDist <= 0.15 ? nearestKf : -1
    const move = (ev: PointerEvent) => {
      const dx = (ev.clientX - startX) / rect.width
      const dy = (ev.clientY - startY) / rect.height
      const nx = origX + dx
      const ny = origY + dy
      setEdit((prev) => {
        if (!prev) return prev
        if (kind === 'text') {
          return {
            ...prev,
            texts: prev.texts.map((t) => {
              if (t.id !== id) return t
              if (dragKfIndex >= 0) {
                const kfs = [...(t.keyframes ?? [])]
                kfs[dragKfIndex] = {
                  ...kfs[dragKfIndex],
                  x: Math.min(0.95, Math.max(0.05, nx)),
                  y: Math.min(0.95, Math.max(0.05, ny)),
                }
                return { ...t, keyframes: kfs }
              }
              return {
                ...t,
                x: Math.min(0.95, Math.max(0.05, nx)),
                y: Math.min(0.95, Math.max(0.05, ny)),
              }
            }),
          }
        }
        if (kind === 'sticker') {
          return {
            ...prev,
            stickers: prev.stickers.map((s) => {
              if (s.id !== id) return s
              if (dragKfIndex >= 0) {
                const kfs = [...(s.keyframes ?? [])]
                kfs[dragKfIndex] = {
                  ...kfs[dragKfIndex],
                  x: Math.min(0.95, Math.max(0.05, nx)),
                  y: Math.min(0.95, Math.max(0.05, ny)),
                }
                return { ...s, keyframes: kfs }
              }
              return {
                ...s,
                x: Math.min(0.95, Math.max(0.05, nx)),
                y: Math.min(0.95, Math.max(0.05, ny)),
              }
            }),
          }
        }
        const list = kind === 'pip' ? prev.pips : (prev.pips2 ?? [])
        const pip = list.find((p) => p.id === id)
        const w = pip?.w ?? 0.32
        const moved = list.map((p) =>
          p.id === id
            ? { ...p, x: Math.min(1 - w, Math.max(0, nx)), y: Math.min(0.95, Math.max(0, ny)) }
            : p,
        )
        return kind === 'pip' ? { ...prev, pips: moved } : { ...prev, pips2: moved }
      })
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    setSelection({ kind, id })
  }

  /** Drag an overlay / music block along the timeline. */
  const onBlockPointerDown = (
    kind: 'text' | 'sticker' | 'pip' | 'pip2' | 'music',
    id: string,
    e: React.PointerEvent,
  ) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return
    e.preventDefault()
    e.stopPropagation()
    const track = timelineRef.current
    const current = editRef.current
    if (!track || !current) return
    const rect = track.getBoundingClientRect()
    const totalDur = editDuration(current)
    if (totalDur <= 0 || rect.width <= 0) return
    const startX = e.clientX
    const orig =
      kind === 'text'
        ? current.texts.find((t) => t.id === id)?.start ?? 0
        : kind === 'sticker'
          ? current.stickers.find((s) => s.id === id)?.start ?? 0
          : kind === 'pip'
            ? current.pips.find((p) => p.id === id)?.start ?? 0
            : kind === 'pip2'
              ? (current.pips2 ?? []).find((p) => p.id === id)?.start ?? 0
              : current.music.find((m) => m.id === id)?.start ?? 0
    const dur =
      kind === 'text'
        ? current.texts.find((t) => t.id === id)?.duration ?? 0
        : kind === 'sticker'
          ? current.stickers.find((s) => s.id === id)?.duration ?? 0
          : kind === 'pip'
            ? current.pips.find((p) => p.id === id)?.duration ?? 0
            : kind === 'pip2'
              ? (current.pips2 ?? []).find((p) => p.id === id)?.duration ?? 0
              : current.music.find((m) => m.id === id)?.duration ?? 0
    const move = (ev: PointerEvent) => {
      const dt = ((ev.clientX - startX) / rect.width) * totalDur
      const next = Math.min(Math.max(0, orig + dt), Math.max(0, totalDur - dur))
      setEdit((prev) => {
        if (!prev) return prev
        if (kind === 'text') {
          return { ...prev, texts: prev.texts.map((t) => (t.id === id ? { ...t, start: next } : t)) }
        }
        if (kind === 'sticker') {
          return { ...prev, stickers: prev.stickers.map((s) => (s.id === id ? { ...s, start: next } : s)) }
        }
        if (kind === 'pip') {
          return { ...prev, pips: prev.pips.map((p) => (p.id === id ? { ...p, start: next } : p)) }
        }
        if (kind === 'pip2') {
          return { ...prev, pips2: (prev.pips2 ?? []).map((p) => (p.id === id ? { ...p, start: next } : p)) }
        }
        return { ...prev, music: prev.music.map((m) => (m.id === id ? { ...m, start: next } : m)) }
      })
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    setSelection({ kind, id })
  }

  /** One PIP overlay in the preview — shared by both overlay tracks.
   * A chroma-keyed PIP renders a <canvas> (updated by rAF from the
   * hidden video element) instead of the <video>; dragging works on
   * the wrapper exactly as for a plain video overlay. */
  const renderPipOverlay = (p: PipOverlay, urls: Map<string, string>, track: 'pips' | 'pips2') => {
    const kind: 'pip' | 'pip2' = track === 'pips' ? 'pip' : 'pip2'
    const active = playhead >= p.start && playhead < p.start + p.duration
    const url = urls.get(p.id)
    const chromaOn = (p.chroma ?? DEFAULT_CHROMA_KEY).enabled
    return (
      <div
        key={p.id}
        role="button"
        aria-label="Picture-in-picture video"
        onPointerDown={(e) => onOverlayPointerDown(kind, p.id, e)}
        onClick={() => setSelection({ kind, id: p.id })}
        className={`absolute cursor-move overflow-hidden rounded-lg ${
          selection?.kind === kind && selection.id === p.id
            ? 'ring-2 ring-white'
            : 'ring-1 ring-white/40'
        }`}
        style={{
          left: `${p.x * 100}%`,
          top: `${p.y * 100}%`,
          width: `${p.w * 100}%`,
          opacity: p.opacity ?? 1,
          mixBlendMode: p.blend ?? 'normal',
          visibility: active ? 'visible' : 'hidden',
          touchAction: 'none',
          ...maskStyle(p.mask),
        }}
      >
        {url ? (
          chromaOn ? (
            <>
              <video
                ref={(el) => {
                  if (el) pipVideoRefs.current.set(p.id, el)
                  else pipVideoRefs.current.delete(p.id)
                }}
                src={url}
                muted
                playsInline
                preload="auto"
                className="hidden"
              />
              <canvas
                ref={(el) => {
                  if (el) pipChromaCanvasRefs.current.set(p.id, el)
                  else pipChromaCanvasRefs.current.delete(p.id)
                }}
                className="pointer-events-none block h-auto w-full bg-transparent"
              />
            </>
          ) : (
            <video
              ref={(el) => {
                if (el) pipVideoRefs.current.set(p.id, el)
                else pipVideoRefs.current.delete(p.id)
              }}
              src={url}
              muted
              playsInline
              preload="auto"
              className="pointer-events-none block h-auto w-full bg-black"
            />
          )
        ) : null}
      </div>
    )
  }

  const sourceW = project?.width ?? 640
  const sourceH = project?.height ?? 360
  const previewAspect =
    !edit || edit.ratio === 'original'
      ? `${sourceW} / ${sourceH}`
      : edit.ratio === '9:16'
        ? '9 / 16'
        : edit.ratio === '1:1'
          ? '1 / 1'
          : edit.ratio === '4:5'
            ? '4 / 5'
            : '4 / 3'
  const previewMaxWidth =
    !edit || edit.ratio === 'original' || edit.ratio === '4:3'
      ? 760
      : edit.ratio === '9:16'
        ? 380
        : 520

  const rulerMarks = total > 0 ? [0, 0.25, 0.5, 0.75, 1] : []

  return (
    <div>
      {/* SVG unsharp-mask filter for the sharpness slider (round 3 §1/§11).
          Referenced as url(#editor-sharpen) by the colour filter. */}
      <svg width="0" height="0" aria-hidden="true" focusable="false" style={{ position: 'absolute' }}>
        <defs>
          <filter id="editor-sharpen" x="-5%" y="-5%" width="110%" height="110%">
            <feGaussianBlur in="SourceGraphic" stdDeviation="0.8" result="blur" />
            <feComposite in="SourceGraphic" in2="blur" operator="arithmetic" k1="0" k2="2" k3="-1" k4="0" result="sharpened" />
          </filter>
        </defs>
      </svg>
      <PageHeader
        title="Studio Editor"
        subtitle={
          project ? `Editing: ${project.title}` : 'Edit, customize and perfect your clips.'
        }
        actions={
          project && edit ? (
            <>
              <span className="flex items-center rounded-xl border border-ink-border bg-ink-panel p-1" role="group" aria-label="Export quality">
                {([720, 1080] as const).map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => setQuality(q)}
                    aria-pressed={quality === q}
                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                      quality === q ? 'bg-brand text-white' : 'text-[var(--color-text-muted)]'
                    }`}
                  >
                    {q}p
                  </button>
                ))}
              </span>
              <button type="button" onClick={saveDraftEdit} className="btn-ghost">
                <Save className="h-4 w-4" /> Save Draft
              </button>
              {exporting ? (
                <button
                  type="button"
                  onClick={() => {
                    exportCancelRef.current = true
                  }}
                  className="btn-ghost"
                >
                  <X className="h-4 w-4" /> Cancel export
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void exportEdit()}
                  disabled={!videoUrl || !edit}
                  title={
                    !videoUrl
                      ? 'Re-select the source file to export'
                      : 'Render the edit in this browser and download the video file'
                  }
                  className="rounded-xl btn-aurora px-4 py-2.5 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Download className="h-4 w-4" /> Export
                </button>
              )}
            </>
          ) : undefined
        }
      />
      {draftMessage ? (
        <p className="mb-4 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-300">
          {draftMessage}
        </p>
      ) : null}
      {exportMessage ? (
        <p className="mb-4 rounded-xl border border-ink-border bg-ink-panel px-4 py-3 text-sm text-[var(--color-text-muted)]">
          {exportMessage}
        </p>
      ) : null}
      {notice ? (
        <p className="mb-4 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
          {notice}
        </p>
      ) : null}
      {exporting ? (
        <div className="mb-4 rounded-xl border border-ink-border bg-ink-panel px-4 py-3">
          <p className="text-sm text-white">
            Recording export… {Math.round(exportProgress * 100)}% — keep this tab open and
            visible until it finishes.
          </p>
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-ink-panel2">
            <div
              className="h-full rounded-full bg-brand transition-all"
              style={{ width: `${Math.round(exportProgress * 100)}%` }}
            />
          </div>
        </div>
      ) : null}

      {!projectId ? (
        projects.length === 0 ? (
          <EmptyState
            title="No projects yet"
            description="No projects yet — import a video in the AI Clipper."
            icon={<FolderOpen className="h-7 w-7" />}
            action={
              <Link
                to="/clipper"
                className="inline-flex items-center gap-2 rounded-xl bg-brand px-4 py-2.5 text-sm font-medium text-white"
              >
                <Upload className="h-4 w-4" /> Open the AI Clipper
              </Link>
            }
          />
        ) : (
          <div className="panel-royal p-6">
            <h2 className="font-display text-lg font-semibold text-white">Choose a project to edit</h2>
            <p className="mt-1 text-sm text-[var(--color-text-muted)]">
              Pick one of your imported videos. The editor loads the video from this
              browser session.
            </p>
            <ul className="mt-4 space-y-2">
              {projects.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    onClick={() => navigate(`/editor?project=${p.id}`)}
                    className="flex w-full items-center gap-3 field px-4 py-3 text-left hover:border-brand/60"
                  >
                    <FileVideo className="h-5 w-5 shrink-0 text-brand-light" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-white">
                        {p.title}
                      </span>
                      <span className="block truncate text-xs text-[var(--color-text-muted)]">
                        {pickerDetail(p)}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )
      ) : !project ? (
        <EmptyState
          title="Project not found"
          description="No project matches this link. It may have been removed, or the link is wrong."
          icon={<FolderOpen className="h-7 w-7" />}
          action={
            <Link
              to="/editor"
              className="inline-flex items-center gap-2 rounded-xl bg-brand px-4 py-2.5 text-sm font-medium text-white"
            >
              Choose a project
            </Link>
          }
        />
      ) : !edit ? (
        <div className="panel-royal p-6">
          <p className="text-sm text-[var(--color-text-muted)]">Loading the editor…</p>
        </div>
      ) : !fileAvailable || !videoUrl ? (
        <EmptyState
          title="Source file is not in this browser session"
          description="Source file is not in this browser session — re-select the original file to edit. Video files are kept in memory only and do not survive a page reload."
          icon={<FileVideo className="h-7 w-7" />}
          action={
            <>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-2 rounded-xl bg-brand px-4 py-2.5 text-sm font-medium text-white"
              >
                <Upload className="h-4 w-4" /> Re-select original file
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="video/*"
                className="hidden"
                onChange={(e) => handleReselect(e.target.files?.[0])}
              />
            </>
          }
        />
      ) : (
        <div>
          {/* Hidden media elements: the source video drives the
              preview canvas and the export render; music plays here
              so it stays in sync with the timeline. */}
          <video
            ref={hiddenVideoRef}
            src={videoUrl}
            preload="auto"
            playsInline
            className="pointer-events-none absolute h-1 w-1 opacity-0"
            onLoadedMetadata={(e) => {
              const d = e.currentTarget.duration
              if (Number.isFinite(d)) setVideoDuration(d)
            }}
            onSeeked={() => drawPreview()}
            onLoadedData={() => drawPreview()}
          />
          {edit.music.map((track) => (
            <audio
              key={track.id}
              ref={(el) => {
                if (el) musicAudioRefs.current.set(track.id, el)
                else musicAudioRefs.current.delete(track.id)
              }}
              // Detached audio comes from the project video file itself,
              // not from an uploaded file.
              src={track.kind === 'detached' ? videoUrl : musicUrls.get(track.id)}
              preload="auto"
            />
          ))}
          <p className="mb-3 text-xs text-[var(--color-text-muted)]">
            {project.fileName} · {formatBytes(project.fileSize)}
            {duration != null ? ` · ${formatDuration(duration)}` : ''}
            {project.width && project.height ? ` · ${project.width}×${project.height}` : ''} ·{' '}
            {edit.segments.length} video piece{edit.segments.length === 1 ? '' : 's'} · timeline{' '}
            {formatDuration(total)}
          </p>

          {/* Preview — the canvas draws the composition (same code as
              the export); overlays are HTML so they can be dragged. */}
          <div
            ref={previewBoxRef}
            className="relative mx-auto overflow-hidden rounded-xl bg-black"
            style={{ aspectRatio: previewAspect, maxWidth: previewMaxWidth }}
          >
            <canvas ref={previewCanvasRef} className="absolute inset-0 h-full w-full" />
            {edit.texts.map((t) => {
              const active = playhead >= t.start && playhead < t.start + t.duration
              const vs = textVisualState(t, Math.max(0, playhead - t.start))
              const isOutline = (t.style ?? 'plain') === 'outline'
              return (
                <div
                  key={t.id}
                  role="button"
                  aria-label={`Text overlay: ${t.text}`}
                  onPointerDown={(e) => onOverlayPointerDown('text', t.id, e)}
                  onClick={() => setSelection({ kind: 'text', id: t.id })}
                  className={`absolute max-w-[90%] cursor-move whitespace-nowrap rounded px-1 ${
                    selection?.kind === 'text' && selection.id === t.id
                      ? 'ring-2 ring-white'
                      : ''
                  }`}
                  style={{
                    left: `${vs.x * 100}%`,
                    top: `${vs.y * 100}%`,
                    transform: `translate(-50%, -50%) scale(${vs.scale})`,
                    fontSize: Math.max(12, t.size * previewBox.h),
                    fontFamily:
                      TEXT_FONTS.find((f) => f.id === (t.font ?? 'system'))?.family ??
                      'system-ui, sans-serif',
                    color: isOutline ? 'transparent' : t.color,
                    fontWeight: t.bold ? 700 : 400,
                    textShadow: isOutline ? 'none' : '0 2px 6px rgba(0,0,0,0.85)',
                    opacity: vs.alpha,
                    mixBlendMode: t.blend ?? 'normal',
                    backgroundColor:
                      t.style === 'bar'
                        ? 'rgba(0,0,0,0.55)'
                        : t.style === 'highlight'
                          ? '#facc15'
                          : undefined,
                    padding:
                      t.style === 'bar' || t.style === 'highlight' ? '0.1em 0.35em' : undefined,
                    borderRadius: t.style === 'bar' ? '0.3em' : undefined,
                    WebkitTextStroke: isOutline ? `2px ${t.color}` : undefined,
                    visibility: active ? 'visible' : 'hidden',
                    touchAction: 'none',
                    ...maskStyle(t.mask),
                  }}
                >
                  {vs.text}
                </div>
              )
            })}
            {edit.stickers.map((s) => {
              const active = playhead >= s.start && playhead < s.start + s.duration
              const vs = stickerVisualState(s, Math.max(0, playhead - s.start))
              return (
                <div
                  key={s.id}
                  role="button"
                  aria-label={`Sticker: ${s.glyph}`}
                  onPointerDown={(e) => onOverlayPointerDown('sticker', s.id, e)}
                  onClick={() => setSelection({ kind: 'sticker', id: s.id })}
                  className={`absolute cursor-move rounded px-1 leading-none ${
                    selection?.kind === 'sticker' && selection.id === s.id
                      ? 'ring-2 ring-white'
                      : ''
                  }`}
                  style={{
                    left: `${vs.x * 100}%`,
                    top: `${vs.y * 100}%`,
                    transform: `translate(-50%, -50%) scale(${vs.scale})`,
                    fontSize: Math.max(16, 0.14 * previewBox.h),
                    opacity: vs.opacity,
                    mixBlendMode: s.blend ?? 'normal',
                    visibility: active ? 'visible' : 'hidden',
                    touchAction: 'none',
                    ...maskStyle(s.mask),
                  }}
                >
                  {s.glyph}
                </div>
              )
            })}
            {edit.pips.map((p) => renderPipOverlay(p, pipUrls, 'pips'))}
            {(edit.pips2 ?? []).map((p) => renderPipOverlay(p, pip2Urls, 'pips2'))}
            {!isPlaying ? (
              <button
                type="button"
                onClick={togglePlay}
                aria-label="Play"
                className="absolute left-1/2 top-1/2 flex h-14 w-14 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-black/60 text-white"
              >
                <Play className="h-7 w-7" />
              </button>
            ) : null}
          </div>

          {/* Transport */}
          <div className="mx-auto mt-4 flex max-w-3xl items-center gap-3">
            <button
              type="button"
              onClick={togglePlay}
              aria-label={isPlaying ? 'Pause' : 'Play'}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand text-white"
            >
              {isPlaying ? <Pause className="h-5 w-5" /> : <Play className="h-5 w-5" />}
            </button>
            <span className="shrink-0 text-xs text-white tabular-nums">
              {formatDuration(playhead)} / {formatDuration(total)}
            </span>
            <input
              type="range"
              min={0}
              max={total}
              step={0.1}
              value={Math.min(playhead, total)}
              disabled={total <= 0}
              onChange={(e) => seekTo(Number(e.target.value))}
              aria-label="Seek"
              className="w-full accent-[#7C3AED]"
            />
          </div>

          {/* Timeline */}
          <div ref={timelineRef} className="relative mt-6 select-none">
            <div
              role="slider"
              aria-label="Timeline ruler — click to seek"
              aria-valuemin={0}
              aria-valuemax={total}
              aria-valuenow={Math.round(playhead)}
              tabIndex={0}
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect()
                const frac = Math.min(Math.max(0, (e.clientX - rect.left) / rect.width), 1)
                seekTo(frac * total)
              }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowLeft') seekTo(playhead - 1)
                if (e.key === 'ArrowRight') seekTo(playhead + 1)
              }}
              className="relative h-6 cursor-pointer rounded-lg bg-ink-panel2"
            >
              {rulerMarks.map((f) => (
                <span
                  key={f}
                  className="absolute top-1 text-[10px] text-[var(--color-text-muted)] tabular-nums"
                  style={{ left: `${f * 100}%`, transform: 'translateX(-50%)' }}
                >
                  {formatDuration(total * f)}
                </span>
              ))}
            </div>

            <p className="mt-3 text-[11px] font-medium text-[var(--color-text-muted)]">Video</p>
            <div className="relative mt-1 h-14 rounded-lg bg-ink-panel2">
              {edit.segments.map((seg, i) => {
                const start = segmentTimelineStart(edit, i)
                const len = segmentTimelineLength(seg)
                const left = total > 0 ? (start / total) * 100 : 0
                const width = total > 0 ? (len / total) * 100 : 0
                const segFrames = frames
                  .filter((_, fi) => {
                    const t = (duration ?? 0) * FRAME_FRACTIONS[fi]
                    return t >= seg.sourceStart && t <= seg.sourceEnd
                  })
                  .slice(0, 4)
                const selected = selection?.kind === 'segment' && selection.id === seg.id
                const frozen = isFrozenSegment(seg)
                const transitionLabel =
                  seg.transition && seg.transition.type !== 'none'
                    ? TRANSITIONS.find((t) => t.id === seg.transition.type)?.label ?? seg.transition.type
                    : null
                return (
                  <button
                    key={seg.id}
                    type="button"
                    onClick={() => {
                      setSelection({ kind: 'segment', id: seg.id })
                      seekTo(start)
                    }}
                    aria-label={
                      frozen
                        ? `Freeze frame, ${seg.freezeSeconds} seconds`
                        : `Video piece ${i + 1}: ${formatDuration(seg.sourceStart)} to ${formatDuration(seg.sourceEnd)}`
                    }
                    className={`absolute bottom-1 top-1 overflow-hidden rounded-md border text-left ${
                      frozen
                        ? 'border-cyan-300/70 bg-cyan-700/50'
                        : selected
                          ? 'border-white ring-2 ring-brand'
                          : 'border-ink-border'
                    }`}
                    style={{ left: `${left}%`, width: `calc(${width}% - 2px)` }}
                  >
                    <span className="flex h-full w-full">
                      {frozen ? (
                        <span className="flex h-full w-full items-center justify-center bg-cyan-800/60 text-[11px] font-semibold text-cyan-100">
                          Freeze · {seg.freezeSeconds}s
                        </span>
                      ) : segFrames.length > 0 ? (
                        segFrames.map((src, fi) => (
                          <img
                            key={fi}
                            src={src}
                            alt=""
                            className="h-full min-w-0 flex-1 object-cover"
                          />
                        ))
                      ) : (
                        <span className="flex h-full w-full items-center justify-center bg-ink-panel text-[10px] text-white">
                          {formatDuration(seg.sourceStart)}–{formatDuration(seg.sourceEnd)}
                        </span>
                      )}
                    </span>
                    {seg.speed !== 1 && !frozen ? (
                      <span className="absolute right-1 top-1 rounded bg-black/70 px-1 text-[10px] font-semibold text-white">
                        {seg.speed}×
                      </span>
                    ) : null}
                    {transitionLabel ? (
                      <span className="absolute left-1 top-1 rounded bg-black/70 px-1 text-[10px] font-semibold text-white">
                        {transitionLabel}
                      </span>
                    ) : null}
                    {!frozen && seg.filter !== 'none' ? (
                      <span className="absolute bottom-1 left-1 rounded bg-black/70 px-1 text-[10px] font-semibold text-white">
                        {FILTERS.find((f) => f.id === seg.filter)?.label ?? seg.filter}
                      </span>
                    ) : null}
                    {!frozen && seg.speedCurve && seg.speedCurve !== 'constant' ? (
                      <span className="absolute bottom-1 right-1 rounded bg-black/70 px-1 text-[10px] font-semibold text-white">
                        {SPEED_CURVES.find((c) => c.id === seg.speedCurve)?.label ?? seg.speedCurve}
                      </span>
                    ) : null}
                  </button>
                )
              })}
            </div>

            <p className="mt-3 text-[11px] font-medium text-[var(--color-text-muted)]">Audio</p>
            <div className="relative mt-1 h-10 rounded-lg bg-ink-panel2">
              {edit.music.length === 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    setTool('audio')
                    musicInputRef.current?.click()
                  }}
                  className="flex h-full w-full items-center justify-center gap-1 text-xs text-[var(--color-text-muted)] hover:text-white"
                >
                  <Plus className="h-3.5 w-3.5" /> Add audio
                </button>
              ) : (
                edit.music.map((m) => {
                  const left = total > 0 ? (m.start / total) * 100 : 0
                  const width = total > 0 ? (m.duration / total) * 100 : 0
                  const selected = selection?.kind === 'music' && selection.id === m.id
                  return (
                    <div
                      key={m.id}
                      role="button"
                      aria-label={`Music: ${m.kind === 'detached' ? 'Detached audio' : m.name}`}
                      onPointerDown={(e) => onBlockPointerDown('music', m.id, e)}
                      onClick={() => setSelection({ kind: 'music', id: m.id })}
                      className={`absolute bottom-1 top-1 flex cursor-move items-center gap-1 overflow-hidden rounded-md border px-2 text-xs text-white ${
                        selected ? 'border-white bg-brand/60 ring-2 ring-brand' : 'border-ink-border bg-emerald-600/40'
                      }`}
                      style={{ left: `${left}%`, width: `calc(${width}% - 2px)` }}
                    >
                      <Music className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">
                        {m.kind === 'detached' ? 'Detached audio' : m.name}
                      </span>
                    </div>
                  )
                })
              )}
            </div>

            <p className="mt-3 text-[11px] font-medium text-[var(--color-text-muted)]">Text</p>
            <div className="relative mt-1 h-10 rounded-lg bg-ink-panel2">
              {edit.texts.map((t) => {
                const left = total > 0 ? (t.start / total) * 100 : 0
                const width = total > 0 ? (t.duration / total) * 100 : 0
                const selected = selection?.kind === 'text' && selection.id === t.id
                return (
                  <div
                    key={t.id}
                    role="button"
                    aria-label={`Text: ${t.text}`}
                    onPointerDown={(e) => onBlockPointerDown('text', t.id, e)}
                    onClick={() => setSelection({ kind: 'text', id: t.id })}
                    className={`absolute bottom-1 top-1 flex cursor-move items-center overflow-hidden rounded-md border px-2 text-xs text-white ${
                      selected ? 'border-white bg-brand/60 ring-2 ring-brand' : 'border-ink-border bg-sky-600/40'
                    }`}
                    style={{ left: `${left}%`, width: `calc(${width}% - 2px)` }}
                  >
                    <span className="truncate">{t.text}</span>
                  </div>
                )
              })}
            </div>

            <p className="mt-3 text-[11px] font-medium text-[var(--color-text-muted)]">Stickers</p>
            <div className="relative mt-1 h-10 rounded-lg bg-ink-panel2">
              {edit.stickers.map((s) => {
                const left = total > 0 ? (s.start / total) * 100 : 0
                const width = total > 0 ? (s.duration / total) * 100 : 0
                const selected = selection?.kind === 'sticker' && selection.id === s.id
                return (
                  <div
                    key={s.id}
                    role="button"
                    aria-label={`Sticker: ${s.glyph}`}
                    onPointerDown={(e) => onBlockPointerDown('sticker', s.id, e)}
                    onClick={() => setSelection({ kind: 'sticker', id: s.id })}
                    className={`absolute bottom-1 top-1 flex cursor-move items-center justify-center overflow-hidden rounded-md border text-base ${
                      selected ? 'border-white bg-brand/60 ring-2 ring-brand' : 'border-ink-border bg-amber-600/40'
                    }`}
                    style={{ left: `${left}%`, width: `calc(${width}% - 2px)` }}
                  >
                    {s.glyph}
                  </div>
                )
              })}
            </div>

            <p className="mt-3 text-[11px] font-medium text-[var(--color-text-muted)]">Picture-in-picture</p>
            <div className="relative mt-1 h-10 rounded-lg bg-ink-panel2">
              {edit.pips.map((p) => {
                const left = total > 0 ? (p.start / total) * 100 : 0
                const width = total > 0 ? (p.duration / total) * 100 : 0
                const selected = selection?.kind === 'pip' && selection.id === p.id
                return (
                  <div
                    key={p.id}
                    role="button"
                    aria-label="Picture-in-picture video"
                    onPointerDown={(e) => onBlockPointerDown('pip', p.id, e)}
                    onClick={() => setSelection({ kind: 'pip', id: p.id })}
                    className={`absolute bottom-1 top-1 flex cursor-move items-center overflow-hidden rounded-md border px-2 text-xs text-white ${
                      selected ? 'border-white bg-brand/60 ring-2 ring-brand' : 'border-ink-border bg-violet-600/40'
                    }`}
                    style={{ left: `${left}%`, width: `calc(${width}% - 2px)` }}
                  >
                    <span className="truncate">Video overlay</span>
                  </div>
                )
              })}
            </div>

            <p className="mt-3 text-[11px] font-medium text-[var(--color-text-muted)]">Overlay video 2</p>
            <div className="relative mt-1 h-10 rounded-lg bg-ink-panel2">
              {(edit.pips2 ?? []).map((p) => {
                const left = total > 0 ? (p.start / total) * 100 : 0
                const width = total > 0 ? (p.duration / total) * 100 : 0
                const selected = selection?.kind === 'pip2' && selection.id === p.id
                return (
                  <div
                    key={p.id}
                    role="button"
                    aria-label="Picture-in-picture video 2"
                    onPointerDown={(e) => onBlockPointerDown('pip2', p.id, e)}
                    onClick={() => setSelection({ kind: 'pip2', id: p.id })}
                    className={`absolute bottom-1 top-1 flex cursor-move items-center overflow-hidden rounded-md border px-2 text-xs text-white ${
                      selected ? 'border-white bg-brand/60 ring-2 ring-brand' : 'border-ink-border bg-violet-600/40'
                    }`}
                    style={{ left: `${left}%`, width: `calc(${width}% - 2px)` }}
                  >
                    <span className="truncate">Video overlay 2</span>
                  </div>
                )
              })}
            </div>

            <div
              aria-hidden="true"
              className="pointer-events-none absolute bottom-0 top-6 w-0.5 bg-white"
              style={{ left: total > 0 ? `${(playhead / total) * 100}%` : '0%' }}
            />
            <p className="mt-2 text-xs text-[var(--color-text-muted)]">
              Tap a piece to select it. Drag text, sticker, picture-in-picture and music blocks
              to move them on the timeline. Click the ruler to seek.
            </p>
          </div>

          {/* Bottom toolbar — Templates / Edit / Audio / Text / Stickers / PIP / Effects / Ratio */}
          <div className="mt-5 flex gap-1 overflow-x-auto rounded-2xl border border-ink-border bg-ink-panel p-2" role="tablist" aria-label="Editor tools">
            {TOOLS.map((t) => {
              const Icon = t.icon
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={tool === t.id}
                  onClick={() => setTool(t.id)}
                  className={`flex shrink-0 flex-col items-center gap-1 rounded-xl px-4 py-2.5 text-xs font-medium ${
                    tool === t.id
                      ? 'bg-brand text-white'
                      : 'text-[var(--color-text-muted)] hover:bg-ink-panel2 hover:text-white'
                  }`}
                >
                  <Icon className="h-5 w-5" />
                  {t.label}
                </button>
              )
            })}
          </div>

          <div className="mt-3 panel-royal p-4">
            {tool === 'templates' && (
              <div className="space-y-3">
                <p className="text-sm text-[var(--color-text-muted)]">
                  One-tap looks — a template sets the filter, transitions, text style and motion
                  for the whole edit. You can still change any piece afterwards.
                </p>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {EDIT_TEMPLATES.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => {
                        patchEdit((prev) => applyTemplate(prev, t.id))
                        setNotice(
                          `Template “${t.label}” applied — filter, transitions, text style and motion updated across the edit.`,
                        )
                      }}
                      className="rounded-xl border border-ink-border bg-ink-panel2 p-3 text-left hover:border-brand/60"
                    >
                      <span className="block text-sm font-semibold text-white">{t.label}</span>
                      <span className="mt-0.5 block text-xs text-[var(--color-text-muted)]">
                        {t.blurb}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {tool === 'edit' && (
              <>
                {extractNote ? (
                  <p className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
                    {extractNote}
                  </p>
                ) : null}
                {selectedSegment ? (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={splitAtPlayhead}
                      disabled={isFrozenSegment(selectedSegment)}
                      title={
                        isFrozenSegment(selectedSegment)
                          ? 'Split is not available on a freeze frame'
                          : undefined
                      }
                      className="btn-ghost disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <Split className="h-4 w-4" /> Split at playhead
                    </button>
                    <button type="button" onClick={extractAudio} className="btn-ghost">
                      <Music className="h-4 w-4" /> Extract audio
                    </button>
                    {isFrozenSegment(selectedSegment) ? null : (
                      <button
                        type="button"
                        onClick={freezeAtPlayhead}
                        disabled={!playheadInsideSelected}
                        title={
                          playheadInsideSelected
                            ? 'Hold this frame for 1 second'
                            : 'Move the playhead inside this piece to freeze a frame'
                        }
                        className="btn-ghost disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <Pause className="h-4 w-4" /> Freeze frame
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        patchSelectedSegment({
                          rotate: ((selectedSegment.rotate + 90) % 360) as 0 | 90 | 180 | 270,
                        })
                      }
                      className="btn-ghost"
                    >
                      <RotateCw className="h-4 w-4" /> Rotate ({selectedSegment.rotate}°)
                    </button>
                    <button
                      type="button"
                      onClick={() => patchSelectedSegment({ flip: !selectedSegment.flip })}
                      className="btn-ghost"
                      aria-pressed={selectedSegment.flip}
                    >
                      <FlipHorizontal2 className="h-4 w-4" /> Flip {selectedSegment.flip ? 'on' : 'off'}
                    </button>
                    <button type="button" onClick={duplicateSelectedSegment} className="btn-ghost">
                      <Copy className="h-4 w-4" /> Duplicate
                    </button>
                    <button
                      type="button"
                      onClick={deleteSelectedSegment}
                      className="inline-flex items-center gap-2 rounded-xl border border-red-500/50 bg-red-500/10 px-4 py-2.5 text-sm font-medium text-red-300"
                    >
                      <Trash2 className="h-4 w-4" /> Delete
                    </button>
                  </div>
                  {isFrozenSegment(selectedSegment) ? (
                    <p className="text-xs text-[var(--color-text-muted)]">
                      This piece is a freeze frame — split is not available on it. Change its
                      length below or delete it.
                    </p>
                  ) : null}
                  {isFrozenSegment(selectedSegment) ? (
                    <>
                      <label className="block">
                        <span className="flex items-center justify-between text-xs text-[var(--color-text-muted)]">
                          <span>Freeze length</span>
                          <span className="text-white tabular-nums">
                            {selectedSegment.freezeSeconds.toFixed(1)}s
                          </span>
                        </span>
                        <input
                          type="range"
                          min={0.5}
                          max={3}
                          step={0.1}
                          value={selectedSegment.freezeSeconds}
                          onChange={(e) =>
                            patchSelectedSegment({ freezeSeconds: Number(e.target.value) })
                          }
                          aria-label="Freeze length"
                          className="mt-1 w-full accent-[#7C3AED]"
                        />
                      </label>
                      <p className="text-xs text-[var(--color-text-muted)]">
                        Freeze frame at {formatDuration(selectedSegment.sourceStart)} of the
                        source video, held for {selectedSegment.freezeSeconds.toFixed(1)}s.
                      </p>
                    </>
                  ) : (
                    <>
                      <div>
                        <span className="text-xs text-[var(--color-text-muted)]">
                          Speed curve — {SPEED_CURVES.find((c) => c.id === selectedSegment.speedCurve)?.label ?? 'Constant'}
                        </span>
                        <span className="mt-2 flex flex-wrap gap-1" role="group" aria-label="Speed curve">
                          {SPEED_CURVES.map((c) => (
                            <button
                              key={c.id}
                              type="button"
                              onClick={() => patchSelectedSegment({ speedCurve: c.id })}
                              aria-pressed={selectedSegment.speedCurve === c.id}
                              className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                                selectedSegment.speedCurve === c.id
                                  ? 'bg-brand text-white'
                                  : 'border border-ink-border bg-ink-panel2 text-[var(--color-text-muted)]'
                              }`}
                            >
                              {c.label}
                            </button>
                          ))}
                        </span>
                        <p className="mt-1 text-xs text-[var(--color-text-muted)]">
                          The curve changes how the speed buttons above play out across this
                          piece — Ramp in speeds up, Ramp out slows down, Slow-mo holds half
                          speed.
                        </p>
                      </div>
                      {selectedSegmentIndex > 0 ? (
                        <div>
                          <span className="text-xs text-[var(--color-text-muted)]">
                            Transition in —{' '}
                            {TRANSITIONS.find((t) => t.id === selectedSegment.transition?.type)
                              ?.label ?? 'None'}
                          </span>
                          <span className="mt-2 flex flex-wrap gap-1" role="group" aria-label="Transition in">
                            {TRANSITIONS.map((t) => (
                              <button
                                key={t.id}
                                type="button"
                                onClick={() =>
                                  patchSelectedSegment({
                                    transition: {
                                      type: t.id,
                                      duration: selectedSegment.transition?.duration ?? 0.5,
                                    },
                                  })
                                }
                                aria-pressed={selectedSegment.transition?.type === t.id}
                                className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                                  selectedSegment.transition?.type === t.id
                                    ? 'bg-brand text-white'
                                    : 'border border-ink-border bg-ink-panel2 text-[var(--color-text-muted)]'
                                }`}
                              >
                                {t.label}
                              </button>
                            ))}
                          </span>
                          {selectedSegment.transition &&
                          selectedSegment.transition.type !== 'none' ? (
                            <label className="mt-2 block">
                              <span className="flex items-center justify-between text-xs text-[var(--color-text-muted)]">
                                <span>Transition length</span>
                                <span className="text-white tabular-nums">
                                  {selectedSegment.transition.duration.toFixed(2)}s
                                </span>
                              </span>
                              <input
                                type="range"
                                min={0.2}
                                max={1}
                                step={0.05}
                                value={selectedSegment.transition.duration}
                                onChange={(e) =>
                                  patchSelectedSegment({
                                    transition: {
                                      type: selectedSegment.transition?.type ?? 'fade',
                                      duration: Number(e.target.value),
                                    },
                                  })
                                }
                                aria-label="Transition length"
                                className="mt-1 w-full accent-[#7C3AED]"
                              />
                            </label>
                          ) : null}
                        </div>
                      ) : null}
                    </>
                  )}
                  <div>
                    <span className="flex items-center gap-2 text-xs text-[var(--color-text-muted)]">
                      <Gauge className="h-4 w-4" /> Speed — {selectedSegment.speed}×
                    </span>
                    <span className="mt-2 flex flex-wrap gap-1" role="group" aria-label="Speed">
                      {SPEEDS.map((s) => (
                        <button
                          key={s}
                          type="button"
                          onClick={() => patchSelectedSegment({ speed: s })}
                          aria-pressed={selectedSegment.speed === s}
                          className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                            selectedSegment.speed === s
                              ? 'bg-brand text-white'
                              : 'border border-ink-border bg-ink-panel2 text-[var(--color-text-muted)]'
                          }`}
                        >
                          {s}×
                        </button>
                      ))}
                    </span>
                  </div>
                  <label className="block">
                    <span className="flex items-center justify-between text-xs text-[var(--color-text-muted)]">
                      <span className="flex items-center gap-2">
                        <Volume2 className="h-4 w-4" /> Volume
                      </span>
                      <span className="text-white tabular-nums">
                        {Math.round(selectedSegment.volume * 100)}%
                      </span>
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={selectedSegment.volume}
                      onChange={(e) => patchSelectedSegment({ volume: Number(e.target.value) })}
                      aria-label="Clip volume"
                      className="mt-1 w-full accent-[#7C3AED]"
                    />
                  </label>
                  {/* Colour adjustment (round 3 §1) */}
                  <div className="space-y-3 rounded-xl border border-ink-border bg-ink-panel2 p-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-white">Colour</span>
                      <button
                        type="button"
                        onClick={() => patchSelectedSegment({ color: DEFAULT_COLOR_ADJUST })}
                        className="rounded-lg border border-ink-border px-2 py-1 text-xs text-[var(--color-text-muted)] hover:text-white"
                      >
                        Reset
                      </button>
                    </div>
                    <ColorSlider
                      label="Brightness"
                      value={selectedColor.brightness}
                      min={0.5}
                      max={1.5}
                      step={0.05}
                      display={`${Math.round(selectedColor.brightness * 100)}%`}
                      onChange={(v) => patchColor({ brightness: v })}
                    />
                    <ColorSlider
                      label="Contrast"
                      value={selectedColor.contrast}
                      min={0.5}
                      max={1.5}
                      step={0.05}
                      display={`${Math.round(selectedColor.contrast * 100)}%`}
                      onChange={(v) => patchColor({ contrast: v })}
                    />
                    <ColorSlider
                      label="Saturation"
                      value={selectedColor.saturation}
                      min={0}
                      max={2}
                      step={0.05}
                      display={`${Math.round(selectedColor.saturation * 100)}%`}
                      onChange={(v) => patchColor({ saturation: v })}
                    />
                    <ColorSlider
                      label="Warmth"
                      value={selectedColor.warmth}
                      min={-1}
                      max={1}
                      step={0.05}
                      display={
                        selectedColor.warmth > 0
                          ? `+${selectedColor.warmth.toFixed(2)}`
                          : selectedColor.warmth.toFixed(2)
                      }
                      onChange={(v) => patchColor({ warmth: v })}
                    />
                    <ColorSlider
                      label="Sharpness"
                      value={selectedColor.sharpness}
                      min={0}
                      max={1}
                      step={0.05}
                      display={`${Math.round(selectedColor.sharpness * 100)}%`}
                      onChange={(v) => patchColor({ sharpness: v })}
                    />
                  </div>
                  {/* Reverse video (round 3 §7) */}
                  {isFrozenSegment(selectedSegment) ? null : (
                    <div className="space-y-1">
                      <span className="text-xs text-[var(--color-text-muted)]">Reverse video</span>
                      <div>
                        <button
                          type="button"
                          onClick={() =>
                            patchSelectedSegment({ reversed: !(selectedSegment.reversed ?? false) })
                          }
                          aria-pressed={selectedSegment.reversed ?? false}
                          className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                            selectedSegment.reversed
                              ? 'bg-brand text-white'
                              : 'border border-ink-border bg-ink-panel2 text-[var(--color-text-muted)]'
                          }`}
                        >
                          Reverse {selectedSegment.reversed ? 'on' : 'off'}
                        </button>
                      </div>
                      {selectedSegment.reversed ? (
                        <p className="text-xs text-amber-200">
                          Reversed pieces play without sound — audio reversal is not supported in
                          this browser export.
                        </p>
                      ) : null}
                    </div>
                  )}
                  {/* Background removal (round 3 §8/§10) */}
                  <div className="space-y-2 rounded-xl border border-ink-border bg-ink-panel2 p-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-white">Remove background</span>
                      <button
                        type="button"
                        onClick={() => void toggleBackgroundRemoval()}
                        disabled={segState === 'loading' || segState === 'unavailable'}
                        aria-pressed={selectedSegment.removeBackground ?? false}
                        className={`rounded-lg px-3 py-1.5 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-40 ${
                          selectedSegment.removeBackground
                            ? 'bg-brand text-white'
                            : 'border border-ink-border bg-ink-panel2 text-[var(--color-text-muted)]'
                        }`}
                      >
                        {selectedSegment.removeBackground ? 'On' : 'Off'}
                      </button>
                    </div>
                    {segState === 'loading' ? (
                      <p className="text-xs text-[var(--color-text-muted)]">
                        {segNote ?? 'Loading background-removal model…'}
                      </p>
                    ) : null}
                    {segState === 'unavailable' ? (
                      <p className="text-xs text-amber-200">
                        {segNote ?? 'Background removal is not available in this browser.'}
                      </p>
                    ) : null}
                    {segState === 'idle' && !selectedSegment.removeBackground ? (
                      <p className="text-xs text-[var(--color-text-muted)]">
                        Cuts the person out of the background. The model downloads on first use.
                      </p>
                    ) : null}
                    {selectedSegment.removeBackground ? (
                      <>
                        <div>
                          <span className="text-xs text-[var(--color-text-muted)]">
                            Background mode
                          </span>
                          <span className="mt-2 flex flex-wrap gap-1" role="group" aria-label="Background mode">
                            {(
                              [
                                { id: 'cutout', label: 'Cutout' },
                                { id: 'color', label: 'Colour' },
                              ] as const
                            ).map((m) => (
                              <button
                                key={m.id}
                                type="button"
                                onClick={() => patchSelectedSegment({ bgMode: m.id })}
                                aria-pressed={(selectedSegment.bgMode ?? 'cutout') === m.id}
                                className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                                  (selectedSegment.bgMode ?? 'cutout') === m.id
                                    ? 'bg-brand text-white'
                                    : 'border border-ink-border bg-ink-panel2 text-[var(--color-text-muted)]'
                                }`}
                              >
                                {m.label}
                              </button>
                            ))}
                          </span>
                        </div>
                        {(selectedSegment.bgMode ?? 'cutout') === 'color' ? (
                          <label className="flex items-center gap-2 text-xs text-[var(--color-text-muted)]">
                            Background colour
                            <input
                              type="color"
                              value={selectedSegment.bgColor ?? '#000000'}
                              onChange={(e) =>
                                patchSelectedSegment({ bgColor: e.target.value })
                              }
                              aria-label="Background replacement colour"
                              className="h-8 w-10 cursor-pointer rounded border border-ink-border bg-transparent"
                            />
                            <span className="text-white tabular-nums">
                              {selectedSegment.bgColor ?? '#000000'}
                            </span>
                          </label>
                        ) : null}
                      </>
                    ) : null}
                  </div>
                  {isFrozenSegment(selectedSegment) ? null : (
                    <p className="text-xs text-[var(--color-text-muted)]">
                      Piece {formatDuration(selectedSegment.sourceStart)} –{' '}
                      {formatDuration(selectedSegment.sourceEnd)} of the source video.
                    </p>
                  )}
                </div>
              ) : (
                <p className="text-sm text-[var(--color-text-muted)]">
                  Tap a video piece on the timeline to edit it — split, speed, volume, rotate,
                  flip, duplicate or delete it.
                </p>
                )}
              </>
            )}

            {tool === 'audio' && (
              <div className="space-y-4">
                <div>
                  <button
                    type="button"
                    onClick={() => musicInputRef.current?.click()}
                    className="inline-flex items-center gap-2 rounded-xl bg-brand px-4 py-2.5 text-sm font-medium text-white"
                  >
                    <Upload className="h-4 w-4" /> Add audio
                  </button>
                  <input
                    ref={musicInputRef}
                    type="file"
                    accept="audio/*"
                    className="hidden"
                    onChange={(e) => {
                      addMusicFile(e.target.files?.[0])
                      e.target.value = ''
                    }}
                  />
                </div>

                <div>
                  <span className="text-xs text-[var(--color-text-muted)]">
                    Library music — search free tracks and add one to the timeline
                  </span>
                  <div className="mt-2 flex gap-2">
                    <input
                      type="text"
                      value={musicQuery}
                      onChange={(e) => setMusicQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void searchLibrary()
                      }}
                      placeholder="Search music, e.g. upbeat piano…"
                      aria-label="Search library music"
                      className="min-w-0 flex-1 field"
                    />
                    <button
                      type="button"
                      onClick={() => void searchLibrary()}
                      disabled={!musicQuery.trim() || musicSearching}
                      className="shrink-0 rounded-xl bg-brand px-4 py-2.5 text-sm font-medium text-white disabled:opacity-40"
                    >
                      {musicSearching ? 'Searching…' : 'Search'}
                    </button>
                  </div>
                  {musicError ? (
                    <p className="mt-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                      {musicError}
                    </p>
                  ) : null}
                  {musicResults.length > 0 ? (
                    <ul className="mt-2 space-y-2">
                      {musicResults.map((item) => (
                        <li
                          key={item.id}
                          className="rounded-xl border border-ink-border bg-ink-panel2 p-3"
                        >
                          <p className="text-sm font-medium text-white">
                            {item.title} — {item.creator}
                          </p>
                          <p className="text-xs text-[var(--color-text-muted)]">
                            {item.duration_seconds != null
                              ? `${formatDuration(item.duration_seconds)} · `
                              : ''}
                            {item.license_name || item.license}
                          </p>
                          <div className="mt-2 flex flex-wrap items-center gap-2">
                            <audio controls preload="none" src={item.audio_url} className="h-8 max-w-full" />
                            <button
                              type="button"
                              onClick={() => void addLibraryTrack(item)}
                              disabled={addingLibraryId === item.id}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40"
                            >
                              <Plus className="h-3.5 w-3.5" />
                              {addingLibraryId === item.id ? 'Adding…' : 'Add to timeline'}
                            </button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>

                <div>
                  <span className="text-xs text-[var(--color-text-muted)]">Voiceover</span>
                  {recording ? (
                    <div className="mt-2 flex items-center gap-3 rounded-xl border border-red-500/50 bg-red-500/10 px-3 py-2.5">
                      <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-red-500" />
                      <span className="text-sm text-white tabular-nums">
                        Recording… {formatDuration(recElapsed)}
                      </span>
                      <button
                        type="button"
                        onClick={stopVoiceover}
                        className="ml-auto rounded-lg bg-red-500 px-3 py-1.5 text-xs font-semibold text-white"
                      >
                        Stop
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void startVoiceover()}
                      className="mt-2 inline-flex items-center gap-2 rounded-xl border border-ink-border bg-ink-panel2 px-4 py-2.5 text-sm font-medium text-white hover:border-brand/60"
                    >
                      <Music className="h-4 w-4" /> Record voiceover
                    </button>
                  )}
                  {voiceoverError ? (
                    <p className="mt-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                      {voiceoverError}
                    </p>
                  ) : null}
                  <p className="mt-1 text-xs text-[var(--color-text-muted)]">
                    The voiceover is added at the playhead as its own track.
                  </p>
                </div>

                {edit.music.length === 0 ? (
                  <p className="text-sm text-[var(--color-text-muted)]">
                    No music yet — add an audio file and it plays under the video for the whole
                    timeline.
                  </p>
                ) : (
                  <ul className="space-y-3">
                    {edit.music.map((m) => (
                      <li
                        key={m.id}
                        className={`rounded-xl border p-3 ${
                          selection?.kind === 'music' && selection.id === m.id
                            ? 'border-brand bg-ink-panel2'
                            : 'border-ink-border bg-ink-panel2'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => setSelection({ kind: 'music', id: m.id })}
                          className="block w-full truncate text-left text-sm font-medium text-white"
                        >
                          {m.kind === 'detached' ? 'Detached audio' : m.name}
                          {m.kind === 'detached' ? (
                            <span className="ml-2 text-xs font-normal text-[var(--color-text-muted)]">
                              · from this video
                            </span>
                          ) : m.kind === 'voiceover' ? (
                            <span className="ml-2 text-xs font-normal text-[var(--color-text-muted)]">
                              · voiceover
                            </span>
                          ) : null}
                        </button>
                        <label className="mt-2 block">
                          <span className="flex items-center justify-between text-xs text-[var(--color-text-muted)]">
                            <span>Volume</span>
                            <span className="text-white tabular-nums">{Math.round(m.volume * 100)}%</span>
                          </span>
                          <input
                            type="range"
                            min={0}
                            max={1}
                            step={0.05}
                            value={m.volume}
                            onChange={(e) =>
                              patchEdit((prev) => ({
                                ...prev,
                                music: prev.music.map((track) =>
                                  track.id === m.id
                                    ? { ...track, volume: Number(e.target.value) }
                                    : track,
                                ),
                              }))
                            }
                            aria-label={`Volume for ${m.name}`}
                            className="mt-1 w-full accent-[#7C3AED]"
                          />
                        </label>
                        {selection?.kind === 'music' && selection.id === m.id ? (
                          <>
                            <label className="mt-2 block">
                              <span className="flex items-center justify-between text-xs text-[var(--color-text-muted)]">
                                <span>Fade in</span>
                                <span className="text-white tabular-nums">
                                  {(m.fadeIn ?? 0).toFixed(1)}s
                                </span>
                              </span>
                              <input
                                type="range"
                                min={0}
                                max={3}
                                step={0.1}
                                value={m.fadeIn ?? 0}
                                onChange={(e) =>
                                  patchEdit((prev) => ({
                                    ...prev,
                                    music: prev.music.map((track) =>
                                      track.id === m.id
                                        ? { ...track, fadeIn: Number(e.target.value) }
                                        : track,
                                    ),
                                  }))
                                }
                                aria-label={`Fade in for ${m.name}`}
                                className="mt-1 w-full accent-[#7C3AED]"
                              />
                            </label>
                            <label className="mt-2 block">
                              <span className="flex items-center justify-between text-xs text-[var(--color-text-muted)]">
                                <span>Fade out</span>
                                <span className="text-white tabular-nums">
                                  {(m.fadeOut ?? 0).toFixed(1)}s
                                </span>
                              </span>
                              <input
                                type="range"
                                min={0}
                                max={3}
                                step={0.1}
                                value={m.fadeOut ?? 0}
                                onChange={(e) =>
                                  patchEdit((prev) => ({
                                    ...prev,
                                    music: prev.music.map((track) =>
                                      track.id === m.id
                                        ? { ...track, fadeOut: Number(e.target.value) }
                                        : track,
                                    ),
                                  }))
                                }
                                aria-label={`Fade out for ${m.name}`}
                                className="mt-1 w-full accent-[#7C3AED]"
                              />
                            </label>
                            <div className="mt-2">
                              <span className="text-xs text-[var(--color-text-muted)]">
                                Voice effect
                              </span>
                              <span
                                className="mt-2 flex flex-wrap gap-1"
                                role="group"
                                aria-label={`Voice effect for ${m.name}`}
                              >
                                {VOICE_EFFECTS.map((v) => (
                                  <button
                                    key={v.id}
                                    type="button"
                                    onClick={() =>
                                      patchEdit((prev) => ({
                                        ...prev,
                                        music: prev.music.map((track) =>
                                          track.id === m.id
                                            ? { ...track, voiceEffect: v.id }
                                            : track,
                                        ),
                                      }))
                                    }
                                    aria-pressed={(m.voiceEffect ?? 'none') === v.id}
                                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                                      (m.voiceEffect ?? 'none') === v.id
                                        ? 'bg-brand text-white'
                                        : 'border border-ink-border bg-ink-panel2 text-[var(--color-text-muted)]'
                                    }`}
                                  >
                                    {v.label}
                                  </button>
                                ))}
                              </span>
                              <p className="mt-1 text-xs text-[var(--color-text-muted)]">
                                Chipmunk, Deep and Slow change playback speed with pitch — the
                                track stays in sync with the timeline.
                              </p>
                            </div>
                            <label className="mt-2 flex cursor-pointer items-center gap-2 text-xs text-[var(--color-text-muted)]">
                              <input
                                type="checkbox"
                                checked={m.noiseReduction ?? false}
                                onChange={(e) =>
                                  patchEdit((prev) => ({
                                    ...prev,
                                    music: prev.music.map((track) =>
                                      track.id === m.id
                                        ? { ...track, noiseReduction: e.target.checked }
                                        : track,
                                    ),
                                  }))
                                }
                                className="accent-[#7C3AED]"
                              />
                              Noise reduction — cut low rumble with a high-pass filter
                            </label>
                          </>
                        ) : (
                          <p className="mt-1 text-xs text-[var(--color-text-muted)]">
                            Tap this track to set its fade in / fade out.
                          </p>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setSelection({ kind: 'music', id: m.id })
                            deleteSelectedOverlay()
                          }}
                          className="mt-2 inline-flex items-center gap-1.5 text-xs text-red-300"
                        >
                          <Trash2 className="h-3.5 w-3.5" /> Remove
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {tool === 'text' && (
              <div className="space-y-4">
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={newText}
                    onChange={(e) => setNewText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') addText()
                    }}
                    placeholder="Type text to add…"
                    aria-label="New text overlay"
                    className="min-w-0 flex-1 field"
                  />
                  <button
                    type="button"
                    onClick={addText}
                    disabled={!newText.trim()}
                    className="inline-flex shrink-0 items-center gap-2 rounded-xl bg-brand px-4 py-2.5 text-sm font-medium text-white disabled:opacity-40"
                  >
                    <Plus className="h-4 w-4" /> Add
                  </button>
                </div>
                <div className="rounded-xl border border-ink-border bg-ink-panel2 p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void runAutoCaptions()}
                      disabled={!project || capAvailable === false || capRunning}
                      title={
                        capAvailable === false
                          ? 'Auto captions are not available in this browser'
                          : undefined
                      }
                      className="inline-flex items-center gap-2 rounded-xl bg-brand px-4 py-2.5 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <Type className="h-4 w-4" /> {capRunning ? 'Transcribing…' : 'Auto captions'}
                    </button>
                    {capAvailable === false ? (
                      <span className="text-xs text-amber-200">
                        Auto captions are not available in this browser — transcription needs
                        WebAssembly and network access to download the model.
                      </span>
                    ) : capAvailable === null ? (
                      <span className="text-xs text-[var(--color-text-muted)]">
                        Checking whether auto captions can run here…
                      </span>
                    ) : null}
                  </div>
                  {capNote ? (
                    <p className="mt-2 text-xs text-[var(--color-text-muted)]">{capNote}</p>
                  ) : (
                    <p className="mt-2 text-xs text-[var(--color-text-muted)]">
                      Transcribes the video&apos;s speech in this browser and adds one caption
                      per phrase at the bottom of the screen. Nothing is uploaded.
                    </p>
                  )}
                </div>
                {selectedText ? (
                  <>
                    <label className="block">
                      <span className="text-xs text-[var(--color-text-muted)]">Text</span>
                      <input
                        type="text"
                        value={selectedText.text}
                        onChange={(e) => patchSelectedText({ text: e.target.value })}
                        className="mt-1 w-full field"
                      />
                    </label>
                    <label className="block">
                      <span className="flex items-center justify-between text-xs text-[var(--color-text-muted)]">
                        <span>Size</span>
                        <span className="text-white tabular-nums">
                          {Math.round(selectedText.size * 100)}%
                        </span>
                      </span>
                      <input
                        type="range"
                        min={0.03}
                        max={0.14}
                        step={0.005}
                        value={selectedText.size}
                        onChange={(e) => patchSelectedText({ size: Number(e.target.value) })}
                        aria-label="Text size"
                        className="mt-1 w-full accent-[#7C3AED]"
                      />
                    </label>
                    <div>
                      <span className="text-xs text-[var(--color-text-muted)]">Colour</span>
                      <span className="mt-2 flex flex-wrap gap-2">
                        {TEXT_COLORS.map((c) => (
                          <button
                            key={c}
                            type="button"
                            onClick={() => patchSelectedText({ color: c })}
                            aria-label={`Text colour ${c}`}
                            aria-pressed={selectedText.color === c}
                            className={`flex h-8 w-8 items-center justify-center rounded-full border ${
                              selectedText.color === c ? 'border-white ring-2 ring-brand' : 'border-ink-border'
                            }`}
                            style={{ backgroundColor: c }}
                          >
                            {selectedText.color === c ? (
                              <Check className="h-4 w-4 text-black mix-blend-difference" />
                            ) : null}
                          </button>
                        ))}
                      </span>
                    </div>
                    <div>
                      <span className="text-xs text-[var(--color-text-muted)]">Animation</span>
                      <span className="mt-2 flex flex-wrap gap-1" role="group" aria-label="Text animation">
                        {TEXT_ANIMATIONS.map((a) => (
                          <button
                            key={a.id}
                            type="button"
                            onClick={() => patchSelectedText({ animation: a.id })}
                            aria-pressed={selectedText.animation === a.id}
                            className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                              selectedText.animation === a.id
                                ? 'bg-brand text-white'
                                : 'border border-ink-border bg-ink-panel2 text-[var(--color-text-muted)]'
                            }`}
                          >
                            {a.label}
                          </button>
                        ))}
                      </span>
                    </div>
                    <div>
                      <span className="text-xs text-[var(--color-text-muted)]">Style</span>
                      <span className="mt-2 flex flex-wrap gap-1" role="group" aria-label="Text style">
                        {TEXT_STYLES.map((s) => (
                          <button
                            key={s.id}
                            type="button"
                            onClick={() => patchSelectedText({ style: s.id })}
                            aria-pressed={selectedText.style === s.id}
                            className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                              selectedText.style === s.id
                                ? 'bg-brand text-white'
                                : 'border border-ink-border bg-ink-panel2 text-[var(--color-text-muted)]'
                            }`}
                          >
                            {s.label}
                          </button>
                        ))}
                      </span>
                    </div>
                    <div>
                      <span className="text-xs text-[var(--color-text-muted)]">Font</span>
                      <span className="mt-2 flex flex-wrap gap-1" role="group" aria-label="Text font">
                        {TEXT_FONTS.map((f) => (
                          <button
                            key={f.id}
                            type="button"
                            onClick={() => patchSelectedText({ font: f.id })}
                            aria-pressed={(selectedText.font ?? 'system') === f.id}
                            className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                              (selectedText.font ?? 'system') === f.id
                                ? 'bg-brand text-white'
                                : 'border border-ink-border bg-ink-panel2 text-[var(--color-text-muted)]'
                            }`}
                          >
                            {f.label}
                          </button>
                        ))}
                      </span>
                    </div>
                    <MaskPicker
                      value={selectedText.mask ?? 'none'}
                      onChange={(mask) => patchSelectedText({ mask })}
                    />
                    <div>
                      <span className="text-xs text-[var(--color-text-muted)]">Blend</span>
                      <span className="mt-2 flex flex-wrap gap-1" role="group" aria-label="Text blend mode">
                        {BLEND_MODES.map((b) => (
                          <button
                            key={b.id}
                            type="button"
                            onClick={() => patchSelectedText({ blend: b.id })}
                            aria-pressed={selectedText.blend === b.id}
                            className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                              selectedText.blend === b.id
                                ? 'bg-brand text-white'
                                : 'border border-ink-border bg-ink-panel2 text-[var(--color-text-muted)]'
                            }`}
                          >
                            {b.label}
                          </button>
                        ))}
                      </span>
                    </div>
                    <div className="space-y-2">
                      <span className="text-xs text-[var(--color-text-muted)]">Keyframes</span>
                      <div>
                        <button
                          type="button"
                          onClick={() => addKeyframe('text')}
                          className="btn-ghost"
                        >
                          <Plus className="h-4 w-4" /> Add keyframe at playhead
                        </button>
                      </div>
                      {(selectedText.keyframes ?? []).length === 0 ? (
                        <p className="text-xs text-[var(--color-text-muted)]">
                          No keyframes yet — a keyframe saves this text&apos;s position, size
                          and opacity at the playhead, and the text moves between keyframes.
                        </p>
                      ) : (
                        <ul className="space-y-1">
                          {(selectedText.keyframes ?? []).map((kf, i) => (
                            <li
                              key={i}
                              className="flex items-center gap-2 rounded-lg border border-ink-border bg-ink-panel2 px-3 py-1.5 text-xs text-white"
                            >
                              <span className="tabular-nums">
                                {Math.round(kf.t * 100)}% · x {kf.x.toFixed(2)} · y{' '}
                                {kf.y.toFixed(2)}
                              </span>
                              <button
                                type="button"
                                onClick={() => deleteKeyframe('text', i)}
                                className="ml-auto inline-flex items-center gap-1 text-red-300"
                              >
                                <Trash2 className="h-3.5 w-3.5" /> Delete
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                      <p className="text-xs text-[var(--color-text-muted)]">
                        Drag the text on the preview near a keyframe&apos;s time to move that
                        keyframe; drag it anywhere else to move the text itself.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => patchSelectedText({ bold: !selectedText.bold })}
                        aria-pressed={selectedText.bold}
                        className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                          selectedText.bold
                            ? 'bg-brand text-white'
                            : 'border border-ink-border bg-ink-panel2 text-[var(--color-text-muted)]'
                        }`}
                      >
                        Bold
                      </button>
                      <button
                        type="button"
                        onClick={deleteSelectedOverlay}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/50 bg-red-500/10 px-3 py-1.5 text-xs font-medium text-red-300"
                      >
                        <Trash2 className="h-3.5 w-3.5" /> Delete text
                      </button>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <label className="block">
                        <span className="text-xs text-[var(--color-text-muted)]">Starts at (seconds)</span>
                        <input
                          type="number"
                          min={0}
                          max={total}
                          step={0.1}
                          value={Number(selectedText.start.toFixed(1))}
                          onChange={(e) =>
                            patchSelectedText({
                              start: Math.min(
                                Math.max(0, Number(e.target.value)),
                                Math.max(0, total - selectedText.duration),
                              ),
                            })
                          }
                          className="mt-1 w-full field"
                        />
                      </label>
                      <label className="block">
                        <span className="text-xs text-[var(--color-text-muted)]">Length (seconds)</span>
                        <input
                          type="number"
                          min={0.5}
                          max={total}
                          step={0.1}
                          value={Number(selectedText.duration.toFixed(1))}
                          onChange={(e) =>
                            patchSelectedText({
                              duration: Math.min(
                                Math.max(0.5, Number(e.target.value)),
                                Math.max(0.5, total - selectedText.start),
                              ),
                            })
                          }
                          className="mt-1 w-full field"
                        />
                      </label>
                    </div>
                    <p className="text-xs text-[var(--color-text-muted)]">
                      Drag the text on the preview to move it, or drag its block on the timeline
                      to shift it.
                    </p>
                  </>
                ) : (
                  <p className="text-sm text-[var(--color-text-muted)]">
                    Tap a text block on the timeline to change its words, size or colour.
                  </p>
                )}
              </div>
            )}

            {tool === 'stickers' && (
              <div className="space-y-4">
                <div className="grid grid-cols-5 gap-2 sm:grid-cols-10">
                  {STICKERS.map((g) => (
                    <button
                      key={g}
                      type="button"
                      onClick={() => addSticker(g)}
                      aria-label={`Add sticker ${g}`}
                      className="flex h-12 items-center justify-center rounded-xl border border-ink-border bg-ink-panel2 text-2xl hover:border-brand/60"
                    >
                      {g}
                    </button>
                  ))}
                </div>
                <div>
                  <span className="text-xs text-[var(--color-text-muted)]">Shapes</span>
                  <div className="mt-2 grid grid-cols-5 gap-2 sm:grid-cols-9">
                    {SHAPE_STICKERS.map((g) => (
                      <button
                        key={g}
                        type="button"
                        onClick={() => addSticker(g)}
                        aria-label={`Add shape ${g}`}
                        className="flex h-12 items-center justify-center rounded-xl border border-ink-border bg-ink-panel2 text-2xl text-white hover:border-brand/60"
                      >
                        {g}
                      </button>
                    ))}
                  </div>
                </div>
                {selectedSticker ? (
                  <>
                    <label className="block">
                      <span className="flex items-center justify-between text-xs text-[var(--color-text-muted)]">
                        <span>Opacity</span>
                        <span className="text-white tabular-nums">
                          {Math.round((selectedSticker.opacity ?? 1) * 100)}%
                        </span>
                      </span>
                      <input
                        type="range"
                        min={0.2}
                        max={1}
                        step={0.05}
                        value={selectedSticker.opacity ?? 1}
                        onChange={(e) => patchSelectedSticker({ opacity: Number(e.target.value) })}
                        aria-label="Sticker opacity"
                        className="mt-1 w-full accent-[#7C3AED]"
                      />
                    </label>
                    <div>
                      <span className="text-xs text-[var(--color-text-muted)]">Blend</span>
                      <span className="mt-2 flex flex-wrap gap-1" role="group" aria-label="Sticker blend mode">
                        {BLEND_MODES.map((b) => (
                          <button
                            key={b.id}
                            type="button"
                            onClick={() => patchSelectedSticker({ blend: b.id })}
                            aria-pressed={selectedSticker.blend === b.id}
                            className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                              selectedSticker.blend === b.id
                                ? 'bg-brand text-white'
                                : 'border border-ink-border bg-ink-panel2 text-[var(--color-text-muted)]'
                            }`}
                          >
                            {b.label}
                          </button>
                        ))}
                      </span>
                    </div>
                    <MaskPicker
                      value={selectedSticker.mask ?? 'none'}
                      onChange={(mask) => patchSelectedSticker({ mask })}
                    />
                    <div className="space-y-2">
                      <span className="text-xs text-[var(--color-text-muted)]">Keyframes</span>
                      <div>
                        <button
                          type="button"
                          onClick={() => addKeyframe('sticker')}
                          className="btn-ghost"
                        >
                          <Plus className="h-4 w-4" /> Add keyframe at playhead
                        </button>
                      </div>
                      {(selectedSticker.keyframes ?? []).length === 0 ? (
                        <p className="text-xs text-[var(--color-text-muted)]">
                          No keyframes yet — a keyframe saves this sticker&apos;s position,
                          size and opacity at the playhead, and the sticker moves between
                          keyframes.
                        </p>
                      ) : (
                        <ul className="space-y-1">
                          {(selectedSticker.keyframes ?? []).map((kf, i) => (
                            <li
                              key={i}
                              className="flex items-center gap-2 rounded-lg border border-ink-border bg-ink-panel2 px-3 py-1.5 text-xs text-white"
                            >
                              <span className="tabular-nums">
                                {Math.round(kf.t * 100)}% · x {kf.x.toFixed(2)} · y{' '}
                                {kf.y.toFixed(2)}
                              </span>
                              <button
                                type="button"
                                onClick={() => deleteKeyframe('sticker', i)}
                                className="ml-auto inline-flex items-center gap-1 text-red-300"
                              >
                                <Trash2 className="h-3.5 w-3.5" /> Delete
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                    <label className="block">
                      <span className="flex items-center justify-between text-xs text-[var(--color-text-muted)]">
                        <span>Size</span>
                        <span className="text-white tabular-nums">
                          {Math.round(selectedSticker.scale * 100)}%
                        </span>
                      </span>
                      <input
                        type="range"
                        min={0.5}
                        max={2}
                        step={0.1}
                        value={selectedSticker.scale}
                        onChange={(e) => patchSelectedSticker({ scale: Number(e.target.value) })}
                        aria-label="Sticker size"
                        className="mt-1 w-full accent-[#7C3AED]"
                      />
                    </label>
                    <button
                      type="button"
                      onClick={deleteSelectedOverlay}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/50 bg-red-500/10 px-3 py-1.5 text-xs font-medium text-red-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" /> Delete sticker
                    </button>
                    <p className="text-xs text-[var(--color-text-muted)]">
                      Drag the sticker on the preview to move it, or drag its block on the
                      timeline to shift it.
                    </p>
                  </>
                ) : (
                  <p className="text-sm text-[var(--color-text-muted)]">
                    Tap a sticker to add it at the playhead — it stays on screen for 3 seconds.
                    Tap its block to resize it.
                  </p>
                )}
              </div>
            )}

            {tool === 'pip' && (
              <div className="space-y-3">
                <button
                  type="button"
                  onClick={() => pipInputRef.current?.click()}
                  className="inline-flex items-center gap-2 rounded-xl bg-brand px-4 py-2.5 text-sm font-medium text-white"
                >
                  <Upload className="h-4 w-4" /> Add video overlay
                </button>
                <input
                  ref={pipInputRef}
                  type="file"
                  accept="video/*"
                  className="hidden"
                  onChange={(e) => {
                    addPipFile(e.target.files?.[0], 'pips')
                    e.target.value = ''
                  }}
                />
                <button
                  type="button"
                  onClick={() => pip2InputRef.current?.click()}
                  className="ml-2 inline-flex items-center gap-2 rounded-xl border border-ink-border bg-ink-panel2 px-4 py-2.5 text-sm font-medium text-white hover:border-brand/60"
                >
                  <Upload className="h-4 w-4" /> Add overlay video 2
                </button>
                <input
                  ref={pip2InputRef}
                  type="file"
                  accept="video/*"
                  className="hidden"
                  onChange={(e) => {
                    addPipFile(e.target.files?.[0], 'pips2')
                    e.target.value = ''
                  }}
                />
                {selectedPipAny ? (
                  <>
                    <div>
                      <span className="text-xs text-[var(--color-text-muted)]">Size</span>
                      <span className="mt-2 flex gap-1" role="group" aria-label="Overlay size">
                        {(
                          [
                            { label: 'Small', w: 0.25 },
                            { label: 'Medium', w: 0.35 },
                            { label: 'Large', w: 0.5 },
                          ] as const
                        ).map((s) => (
                          <button
                            key={s.label}
                            type="button"
                            onClick={() => patchSelectedPip({ w: s.w })}
                            aria-pressed={selectedPipAny.w === s.w}
                            className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                              selectedPipAny.w === s.w
                                ? 'bg-brand text-white'
                                : 'border border-ink-border bg-ink-panel2 text-[var(--color-text-muted)]'
                            }`}
                          >
                            {s.label}
                          </button>
                        ))}
                      </span>
                    </div>
                    <label className="block">
                      <span className="flex items-center justify-between text-xs text-[var(--color-text-muted)]">
                        <span>Opacity</span>
                        <span className="text-white tabular-nums">
                          {Math.round((selectedPipAny.opacity ?? 1) * 100)}%
                        </span>
                      </span>
                      <input
                        type="range"
                        min={0.2}
                        max={1}
                        step={0.05}
                        value={selectedPipAny.opacity ?? 1}
                        onChange={(e) => patchSelectedPip({ opacity: Number(e.target.value) })}
                        aria-label="Picture-in-picture opacity"
                        className="mt-1 w-full accent-[#7C3AED]"
                      />
                    </label>
                    <div>
                      <span className="text-xs text-[var(--color-text-muted)]">Blend</span>
                      <span className="mt-2 flex flex-wrap gap-1" role="group" aria-label="Picture-in-picture blend mode">
                        {BLEND_MODES.map((b) => (
                          <button
                            key={b.id}
                            type="button"
                            onClick={() => patchSelectedPip({ blend: b.id })}
                            aria-pressed={selectedPipAny.blend === b.id}
                            className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                              selectedPipAny.blend === b.id
                                ? 'bg-brand text-white'
                                : 'border border-ink-border bg-ink-panel2 text-[var(--color-text-muted)]'
                            }`}
                          >
                            {b.label}
                          </button>
                        ))}
                      </span>
                    </div>
                    <div>
                      <span className="text-xs text-[var(--color-text-muted)]">
                        Green screen (chroma key)
                      </span>
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            patchSelectedPip({
                              chroma: {
                                ...(selectedPipAny.chroma ?? DEFAULT_CHROMA_KEY),
                                enabled: !(selectedPipAny.chroma?.enabled ?? false),
                              },
                            })
                          }
                          aria-pressed={selectedPipAny.chroma?.enabled ?? false}
                          className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                            selectedPipAny.chroma?.enabled
                              ? 'bg-brand text-white'
                              : 'border border-ink-border bg-ink-panel2 text-[var(--color-text-muted)]'
                          }`}
                        >
                          {selectedPipAny.chroma?.enabled ? 'On' : 'Off'}
                        </button>
                        {(selectedPipAny.chroma?.enabled ?? false) ? (
                          <>
                            <span className="flex gap-2">
                              {['#00ff00', '#0000ff', '#ff00ff'].map((c) => (
                                <button
                                  key={c}
                                  type="button"
                                  onClick={() =>
                                    patchSelectedPip({
                                      chroma: {
                                        ...(selectedPipAny.chroma ?? DEFAULT_CHROMA_KEY),
                                        color: c,
                                      },
                                    })
                                  }
                                  aria-label={`Chroma key colour ${c}`}
                                  aria-pressed={(selectedPipAny.chroma?.color ?? '#00ff00') === c}
                                  className={`flex h-8 w-8 items-center justify-center rounded-full border ${
                                    (selectedPipAny.chroma?.color ?? '#00ff00') === c
                                      ? 'border-white ring-2 ring-brand'
                                      : 'border-ink-border'
                                  }`}
                                  style={{ backgroundColor: c }}
                                >
                                  {(selectedPipAny.chroma?.color ?? '#00ff00') === c ? (
                                    <Check className="h-4 w-4 text-black mix-blend-difference" />
                                  ) : null}
                                </button>
                              ))}
                            </span>
                            <label className="flex items-center gap-2 text-xs text-[var(--color-text-muted)]">
                              Custom
                              <input
                                type="color"
                                value={selectedPipAny.chroma?.color ?? '#00ff00'}
                                onChange={(e) =>
                                  patchSelectedPip({
                                    chroma: {
                                      ...(selectedPipAny.chroma ?? DEFAULT_CHROMA_KEY),
                                      color: e.target.value,
                                    },
                                  })
                                }
                                aria-label="Custom chroma key colour"
                                className="h-8 w-10 cursor-pointer rounded border border-ink-border bg-transparent"
                              />
                            </label>
                          </>
                        ) : null}
                      </div>
                      {(selectedPipAny.chroma?.enabled ?? false) ? (
                        <label className="mt-2 block">
                          <span className="flex items-center justify-between text-xs text-[var(--color-text-muted)]">
                            <span>Tolerance</span>
                            <span className="text-white tabular-nums">
                              {(selectedPipAny.chroma?.tolerance ?? 0.3).toFixed(2)}
                            </span>
                          </span>
                          <input
                            type="range"
                            min={0.05}
                            max={0.8}
                            step={0.05}
                            value={selectedPipAny.chroma?.tolerance ?? 0.3}
                            onChange={(e) =>
                              patchSelectedPip({
                                chroma: {
                                  ...(selectedPipAny.chroma ?? DEFAULT_CHROMA_KEY),
                                  tolerance: Number(e.target.value),
                                },
                              })
                            }
                            aria-label="Chroma key tolerance"
                            className="mt-1 w-full accent-[#7C3AED]"
                          />
                        </label>
                      ) : (
                        <p className="mt-1 text-xs text-[var(--color-text-muted)]">
                          Removes a solid-colour background from this overlay video.
                        </p>
                      )}
                    </div>
                    <MaskPicker
                      value={selectedPipAny.mask ?? 'none'}
                      onChange={(mask) => patchSelectedPip({ mask })}
                    />
                    <button
                      type="button"
                      onClick={deleteSelectedOverlay}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/50 bg-red-500/10 px-3 py-1.5 text-xs font-medium text-red-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" /> Delete overlay
                    </button>
                    <p className="text-xs text-[var(--color-text-muted)]">
                      Drag the overlay on the preview to move it. The overlay video plays
                      without sound.
                    </p>
                  </>
                ) : (
                  <p className="text-sm text-[var(--color-text-muted)]">
                    Add a second video as a small overlay on top of the main video.
                  </p>
                )}
              </div>
            )}

            {tool === 'effects' &&
              (selectedSegment ? (
                <div className="space-y-4">
                  <div>
                    <span className="text-xs text-[var(--color-text-muted)]">Filter</span>
                    <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
                      {FILTERS.map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => patchSelectedSegment({ filter: f.id })}
                          aria-pressed={selectedSegment.filter === f.id}
                          className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2.5 text-sm font-medium ${
                            selectedSegment.filter === f.id
                              ? 'border-brand bg-brand/20 text-white'
                              : 'border-ink-border bg-ink-panel2 text-[var(--color-text-muted)] hover:text-white'
                          }`}
                        >
                          {selectedSegment.filter === f.id ? <Check className="h-4 w-4" /> : null}
                          {f.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <span className="text-xs text-[var(--color-text-muted)]">Motion</span>
                    <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
                      {EFFECTS.map((fx) => (
                        <button
                          key={fx.id}
                          type="button"
                          onClick={() => patchSelectedSegment({ effect: fx.id })}
                          aria-pressed={selectedSegment.effect === fx.id}
                          className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2.5 text-sm font-medium ${
                            selectedSegment.effect === fx.id
                              ? 'border-brand bg-brand/20 text-white'
                              : 'border-ink-border bg-ink-panel2 text-[var(--color-text-muted)] hover:text-white'
                          }`}
                        >
                          {selectedSegment.effect === fx.id ? <Check className="h-4 w-4" /> : null}
                          {fx.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <p className="text-xs text-[var(--color-text-muted)]">
                    The filter and motion effect apply to the selected video piece only, and
                    show live in the preview.
                  </p>
                </div>
              ) : (
                <p className="text-sm text-[var(--color-text-muted)]">
                  Tap a video piece on the timeline first, then pick a filter and a motion
                  effect for it.
                </p>
              ))}

            {tool === 'ratio' && (
              <div className="space-y-3">
                <div className="flex flex-wrap gap-2" role="group" aria-label="Aspect ratio">
                  {RATIOS.map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => patchEdit((prev) => ({ ...prev, ratio: r.id }))}
                      aria-pressed={edit.ratio === r.id}
                      className={`rounded-xl border px-4 py-2.5 text-sm font-semibold ${
                        edit.ratio === r.id
                          ? 'border-brand bg-brand/20 text-white'
                          : 'border-ink-border bg-ink-panel2 text-[var(--color-text-muted)] hover:text-white'
                      }`}
                    >
                      {r.label}
                    </button>
                  ))}
                </div>
                <p className="text-xs text-[var(--color-text-muted)]">
                  The ratio changes the preview frame and the exported video. Original keeps
                  the source video&apos;s own shape.
                </p>
              </div>
            )}
          </div>

          <p className="mt-4 text-xs leading-relaxed text-[var(--color-text-muted)]">
            Export records the edit in this browser — the video, text, stickers, music and
            picture-in-picture are all burned into the downloaded file. It runs in real time,
            so a 30-second edit takes about 30 seconds, and the tab must stay open and visible
            while it records. To move a clip&apos;s own audio to a separate track, select the
            piece in the Edit tab and use “Extract audio”.
          </p>
        </div>
      )}
    </div>
  )
}
