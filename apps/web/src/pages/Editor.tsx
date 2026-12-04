import { useCallback, useEffect, useRef, useState } from 'react'
import {
  AudioLines,
  Captions,
  Check,
  Copy,
  Crop,
  Download,
  FileVideo,
  Film,
  Flag,
  FlipHorizontal2,
  FolderOpen,
  Frame,
  Gauge,
  GitMerge,
  Image as ImageIcon,
  Layers,
  LayoutTemplate,
  Lock,
  Mic,
  Music,
  Crosshair,
  Palette,
  Pause,
  PictureInPicture2,
  Play,
  Plus,
  Repeat,
  RotateCw,
  Save,
  Scissors,
  Search,
  Shapes,
  SlidersHorizontal,
  Sparkles,
  Split,
  Sticker,
  Trash2,
  Type,
  Undo2,
  Redo2,
  Unlock,
  Upload,
  Volume2,
  VolumeX,
  Wand2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { EmptyState } from '../components/EmptyState'
import { PageHeader } from '../components/PageHeader'
import { formatBytes, formatDuration } from '../lib/format'
import {
  applyChromaKey,
  applyPipPreset,
  applyTemplate,
  blankEdit,
  buildAutoEdit,
  BLEND_MODES,
  CAPTION_STYLE_PRESETS,
  captionSegmentsToOverlays,
  camAngleAt,
  DEFAULT_CANVAS_BG,
  DEFAULT_CHROMA_KEY,
  DEFAULT_COLOR_ADJUST,
  deleteUserTemplate,
  deleteTimeRange,
  draftKey,
  DUCKING_PROFILES,
  EDIT_TEMPLATES,
  editDuration,
  EFFECTS,
  EXPORT_BITRATES,
  EXPORT_RESOLUTIONS,
  FILTERS,
  flattenEdit,
  formatTimecode,
  frameStepTime,
  interpolateKeyframes,
  invertSelectionIds,
  isFrozenSegment,
  loadDraft,
  loadUserTemplates,
  MASKS,
  musicVolumeAt,
  duckFactorAt,
  newId,
  outputSize,
  pipVisualState,
  PIP_PRESETS,
  placeTransitionsOnBeats,
  segmentAverageSpeed,
  pruneZeroLengthSegments,
  PREVIEW_SPEEDS,
  RATIOS,
  registerCustomFont,
  saveDraft,
  saveUserTemplate,
  SAFE_AREA_PRESETS,
  selectAllSegmentIds,
  segmentAt,
  segmentPosFromSource,
  segmentSourceAt,
  segmentSpeedAt,
  segmentTimelineLength,
  segmentTimelineStart,
  segmentVisualState,
  splitAtTimes,
  switchCamAngle,
  SPEED_CURVES,
  SPEEDS,
  STICKER_ANIMATIONS,
  STICKER_LIBRARY,
  stickerVisualState,
  TEMPLATE_CATEGORIES,
  TEXT_ANIMATIONS,
  TEXT_CARDS,
  TEXT_EFFECTS,
  textCardToOverlay,
  TEXT_FONTS,
  TEXT_STYLES,
  TIMELINE_ZOOM_PRESETS,
  textFontFamily,
  textVisualState,
  TRANSITIONS,
  VOICE_EFFECTS,
  type CanvasBgMode,
  type CaptionStylePreset,
  type AdjustmentLayer,
  type ColorAdjust,
  type DuckingProfileId,
  type EditorEdit,
  type FilterId,
  type ExportFps,
  type ExportQuality,
  type MaskId,
  type MusicKind,
  type MusicTrack,
  type OverlayKeyframe,
  type PipOverlay,
  type SegmentCrop,
  type ShapeKind,
  type ShapeOverlay,
  type StickerOverlay,
  type TextOverlay,
  type TransitionType,
  type UserTemplate,
  type VideoKeyframe,
  type VideoSegment,
} from '../lib/editor-model'
import { isAutoCaptionsAvailable, transcribeVideoFile, type CaptionSegment } from '../lib/editor-captions'
import { isSegmenterLoaded, loadSegmenter, segmentPersonFrame } from '../lib/editor-segmentation'
import {
  applyFrameGradeToCanvas,
  batchExportPieces,
  captureVideoFrame,
  downloadCanvasSnapshot,
  drawSafeAreaGuides,
  drawSplitScreen,
  drawVideoFrame,
  exportSegmentAsGif,
  probeVideo,
  renderEditorExport,
  type EditorExportInputs,
  type VideoProbe,
} from '../lib/editor-export'
import { searchMusicTracks, type MusicTrackItem } from '../lib/mediaLibrary'
import {
  createHistory,
  historyCanRedo,
  historyCanUndo,
  historyPush,
  historyRedo,
  historyUndo,
  type EditHistory,
} from '../lib/editor-history'
import {
  decodeFileToAudioBuffer,
  detectBeats,
  detectSceneCuts,
  findSilences,
  silenceHighlights,
  normalizeGainFactor,
  snapToNearestBeat,
  type SilenceRegion,
} from '../lib/editor-beats'
import {
  centerReframeWindow,
  computeFacePanKeyframes,
  computeSpeakerZoomKeyframes,
  computeStabilization,
  detectFaceWindows,
  facePunchInWindow,
  faceReframeWindow,
  scoreFrameSharpness,
  type FaceBox,
  type StabilizationData,
} from '../lib/editor-reframe'
import { listTtsVoices, previewVoice, synthesizeSpeech } from '../lib/editor-tts'
import {
  captionsToSrt,
  captionsToVtt,
  mergeCaptionWords,
  nudgeCaptionWord,
  splitCaptionWord,
} from '../lib/editor-captions'
import {
  cutsFromTranscript,
  deleteWordsFromSegments,
  findFillerWords,
  transcriptWords,
} from '../lib/editor-transcript'
import {
  DEFAULT_ADVANCED_MASK,
  normaliseAdvancedMask,
  type AdvancedMask,
} from '../lib/editor-masks'
import {
  BUILTIN_LUTS,
  colourGradeBackendAvailable,
  parseCube,
  type ColourGradeResult,
  type CustomLut,
} from '../lib/editor-luts'
import {
  DEFAULT_HSL_ADJUST,
  DEFAULT_RGB_CURVES,
  HSL_BANDS,
  normaliseCurvePoints,
  type HslAdjust,
  type HslBandId,
} from '../lib/editor-curves'
import {
  estimateMixLoudness,
  masteringGainDb,
  measureFileLoudness,
  type LoudnessMeasurement,
} from '../lib/editor-mastering'
import {
  computeHistogram,
  computeWaveform,
  createPeakMeter,
  type HistogramData,
  type PeakMeter,
} from '../lib/editor-scopes'
import {
  applyEffectPresetToEdit,
  applyPendingEffectToEdit,
  deleteEffectPreset,
  deleteSpeedRampPreset,
  loadEffectPresets,
  loadSpeedRampPresets,
  readPendingEffect,
  saveEffectPreset,
  saveSpeedRampPreset,
  type EffectPreset,
  type SpeedRampPreset,
} from '../lib/editor-presets'
import {
  autosaveProject,
  createProjectFromStarter,
  downloadProjectFile,
  downloadTextFile,
  formatProjectTimestamp,
  importVideoFromLink,
  lastAutosaveAt,
  listProjectVersions,
  markersExportText,
  parseProjectFile,
  projectSummaryText,
  PROJECT_STARTERS,
  restoreProjectVersion,
  type ProjectVersion,
} from '../lib/editor-projectfile'
import {
  cancelRenderJob,
  clearFinishedJobs,
  createRenderQueue,
  enqueueRenderJob,
  renderQueueProgress,
  runRenderQueue,
  type RenderQueue,
} from '../lib/editor-queue'
import { gifEncodeLimits } from '../lib/editor-gif'
import {
  TRACKING_HONEST_NOTE,
  trackingToOverlayKeyframes,
  trackPointInVideo,
} from '../lib/editor-tracking'
import {
  DEFAULT_VELOCITY_CURVE,
  normaliseVelocityCurve,
  type BezierVelocityCurve,
} from '../lib/editor-velocity'
import {
  getProject,
  getProjectFile,
  getProjectVideoUrl,
  setProjectFile,
  useProjects,
  type ProjectRecord,
} from '../state/projects'

type ToolTab =
  | 'templates' | 'edit' | 'audio' | 'text' | 'stickers' | 'pip'
  | 'effects' | 'ratio' | 'transitions' | 'filters' | 'captions' | 'canvas'
  | 'ai' | 'mask' | 'audiomix' | 'colour'

/** Timeline track ids for lock / mute / solo (round 4, item 22). */
type TrackId = 'video' | 'audio' | 'text' | 'stickers' | 'pip' | 'pip2' | 'shapes'

/** One in-session export (round 4, item 61): the blob URL stays
 * alive while the tab lives so the file can be re-downloaded. */
interface ExportRecord {
  id: string
  name: string
  size: number
  seconds: number
  url: string
  container: string
  audioOnly: boolean
}

/** One poster-frame candidate (round 4, item 67). */
interface PosterCandidate {
  url: string
  time: number
  score: number
  hasFace: boolean
}

type Selection =
  | { kind: 'segment'; id: string }
  | { kind: 'text'; id: string }
  | { kind: 'sticker'; id: string }
  | { kind: 'shape'; id: string }
  | { kind: 'pip'; id: string }
  | { kind: 'pip2'; id: string }
  | { kind: 'music'; id: string }
  | null

/** Round 4 — named speed presets (item 16). Jump Cut splits the
 * selected piece into 1 s pieces instead of changing speed. */
const SPEED_PRESETS: { id: string; label: string; speed: number | null }[] = [
  { id: 'montage', label: 'Montage', speed: 2 },
  { id: 'hero', label: 'Hero', speed: 0.5 },
  { id: 'bullet', label: 'Bullet', speed: 0.1 },
  { id: 'jump-cut', label: 'Jump Cut', speed: null },
]

/** Round 4 — caption translation targets (MyMemory free endpoint, item 40). */
const TRANSLATE_LANGS: { code: string; label: string }[] = [
  { code: 'es', label: 'Spanish' },
  { code: 'fr', label: 'French' },
  { code: 'de', label: 'German' },
  { code: 'ur', label: 'Urdu' },
  { code: 'hi', label: 'Hindi' },
  { code: 'ar', label: 'Arabic' },
  { code: 'pt', label: 'Portuguese' },
  { code: 'it', label: 'Italian' },
]

/** Round 4 — caption style presets (item 37) and the
 * segments-to-overlays helper live in the model now
 * (CAPTION_STYLE_PRESETS / captionSegmentsToOverlays) — the local
 * duplicates were removed so the preview, the captions tab and the
 * export all share the same four presets. */

/** Round 4 — SFX categories for the sound-effects search (item 5). */
const SFX_CATEGORIES: { id: string; label: string }[] = [
  { id: 'whoosh', label: 'Whoosh' },
  { id: 'pop', label: 'Pop' },
  { id: 'ding', label: 'Ding' },
  { id: 'riser', label: 'Riser' },
  { id: 'impact', label: 'Impact' },
  { id: 'ambient', label: 'Ambient' },
]

/** Round 4 — canvas background modes (items 3, 56). */
const CANVAS_BG_MODES: { id: CanvasBgMode; label: string }[] = [
  { id: 'black', label: 'Black' },
  { id: 'blur', label: 'Blur fill' },
  { id: 'color', label: 'Solid colour' },
  { id: 'image', label: 'Image' },
]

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

/** Round 5 — draggable-points curve editor, shared by the velocity
 * curve (item 2) and the colour curves (item 18). Points are {x, y}
 * in 0..1; the caller maps y to its own range. Drag a point to move
 * it; double-click a point to delete it (at least 2 must remain). */
function PointsCurveEditor({
  points,
  onChange,
  ariaLabel,
}: {
  points: { x: number; y: number }[]
  onChange: (points: { x: number; y: number }[]) => void
  ariaLabel: string
}) {
  const dragRef = useRef<number | null>(null)
  const boxRef = useRef<HTMLDivElement>(null)
  const sorted = [...points].sort((a, b) => a.x - b.x)
  const pointFromEvent = (e: React.PointerEvent): { x: number; y: number } | null => {
    const el = boxRef.current
    if (!el) return null
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return null
    return {
      x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
    }
  }
  const movePoint = (e: React.PointerEvent) => {
    if (dragRef.current === null) return
    const p = pointFromEvent(e)
    if (!p) return
    const idx = dragRef.current
    const next = sorted.map((pt, i) => (i === idx ? p : pt))
    onChange(next)
  }
  return (
    <div
      ref={boxRef}
      role="group"
      aria-label={ariaLabel}
      className="relative h-40 w-full touch-none overflow-hidden rounded-xl border border-ink-border bg-ink-panel2"
      onPointerMove={movePoint}
      onPointerUp={() => {
        dragRef.current = null
      }}
      onPointerLeave={() => {
        dragRef.current = null
      }}
    >
      <svg aria-hidden="true" className="absolute inset-0 h-full w-full" preserveAspectRatio="none" viewBox="0 0 100 100">
        <line x1="0" y1="50" x2="100" y2="50" stroke="rgba(255,255,255,0.12)" strokeWidth="0.5" />
        <line x1="50" y1="0" x2="50" y2="100" stroke="rgba(255,255,255,0.12)" strokeWidth="0.5" />
        <polyline
          points={sorted.map((p) => `${(p.x * 100).toFixed(1)},${(p.y * 100).toFixed(1)}`).join(' ')}
          fill="none"
          stroke="#7C3AED"
          strokeWidth="1.5"
        />
      </svg>
      {sorted.map((p, i) => (
        <button
          key={i}
          type="button"
          aria-label={`Curve point ${i + 1}`}
          title="Drag to move — double-click to delete"
          onPointerDown={(e) => {
            dragRef.current = i
            ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
            e.preventDefault()
          }}
          onPointerMove={movePoint}
          onPointerUp={() => {
            dragRef.current = null
          }}
          onDoubleClick={() => {
            if (sorted.length <= 2) return
            onChange(sorted.filter((_, j) => j !== i))
          }}
          className="absolute h-5 w-5 -translate-x-1/2 -translate-y-1/2 cursor-grab rounded-full border-2 border-white bg-brand active:cursor-grabbing"
          style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%` }}
        />
      ))}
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
  { id: 'transitions', label: 'Transitions', icon: Layers },
  { id: 'filters', label: 'Filters', icon: SlidersHorizontal },
  { id: 'captions', label: 'Captions', icon: Captions },
  { id: 'canvas', label: 'Canvas', icon: Frame },
  { id: 'ai', label: 'AI', icon: Wand2 },
  { id: 'mask', label: 'Mask', icon: Shapes },
  { id: 'audiomix', label: 'Audio Mix', icon: AudioLines },
  { id: 'colour', label: 'Colour', icon: Palette },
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
  const { projects, updateProject, duplicateProject, renameProject, removeProject } =
    useProjects()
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
  // Round 4 — history (editor-history.ts; engine agent owns the file).
  const historyRef = useRef<EditHistory | null>(null)
  const [canUndo, setCanUndo] = useState(false)
  const [canRedo, setCanRedo] = useState(false)
  const lastHistoryPushRef = useRef(0)
  const pendingHistoryRef = useRef<{ edit: EditorEdit | null; timer: number | null }>({
    edit: null,
    timer: null,
  })
  // Round 4 — timeline zoom / multi-select / clipboard.
  const [pxPerSecond, setPxPerSecond] = useState(0) // 0 = fit the whole timeline
  const [timelineWidth, setTimelineWidth] = useState(0) // measured width of the timeline scroller
  const timelineScrollRef = useRef<HTMLDivElement>(null)
  const [multiIds, setMultiIds] = useState<string[]>([])
  const [bulkFilter, setBulkFilter] = useState<FilterId>('none')
  const [clipboard, setClipboard] = useState<VideoSegment[] | null>(null)
  const clipboardRef = useRef<VideoSegment[] | null>(null)
  const multiIdsRef = useRef<string[]>([])
  const selectionRef = useRef<Selection>(null)
  const togglePlayRef = useRef<() => void>(() => {})
  const effPxRef = useRef(40)
  // Round 4 — track lock / mute / solo (item 22). Music tracks carry
  // `muted`/`locked` on the model itself; the other tracks' locks are
  // UI state here (the model has no lock field for them). Video-track
  // mute zeroes segment volumes, remembering the old ones to restore.
  const [lockedTracks, setLockedTracks] = useState<Set<TrackId>>(new Set())
  const [videoMuted, setVideoMuted] = useState(false)
  const prevSegVolumesRef = useRef(new Map<string, number>())
  // Round 4 — markers / loop region.
  const [markerLabel, setMarkerLabel] = useState('')
  // Round 4 — beats / silences / scene split.
  const [beatBusyId, setBeatBusyId] = useState<string | null>(null)
  const [beatNote, setBeatNote] = useState<string | null>(null)
  const [silenceRegions, setSilenceRegions] = useState<SilenceRegion[] | null>(null)
  const [silenceBusy, setSilenceBusy] = useState(false)
  const [silenceNote, setSilenceNote] = useState<string | null>(null)
  const [sceneCandidates, setSceneCandidates] = useState<number[] | null>(null)
  const [sceneBusy, setSceneBusy] = useState(false)
  const [sceneNote, setSceneNote] = useState<string | null>(null)
  // Round 4 — stabilization / reframe / face zoom.
  const [stabBusy, setStabBusy] = useState(false)
  const [stabNote, setStabNote] = useState<string | null>(null)
  const [stabReadyIds, setStabReadyIds] = useState<Set<string>>(new Set())
  const stabDataRef = useRef(new Map<string, StabilizationData | null>())
  const [reframeBusy, setReframeBusy] = useState(false)
  const [reframeNote, setReframeNote] = useState<string | null>(null)
  const [faceZoomNote, setFaceZoomNote] = useState<string | null>(null)
  // Round 4 — canvas background image (file stays in editor state).
  const [bgImageFile, setBgImageFile] = useState<File | null>(null)
  const [bgImageName, setBgImageName] = useState<string | null>(null)
  const [bgImageEl, setBgImageEl] = useState<HTMLImageElement | null>(null)
  const bgImageInputRef = useRef<HTMLInputElement>(null)
  // Round 4 — captions.
  const [captionPreset, setCaptionPreset] = useState<CaptionStylePreset>('tiktok')
  const [karaokeOn, setKaraokeOn] = useState(true)
  const [captionIds, setCaptionIds] = useState<Set<string>>(new Set())
  const [translateLang, setTranslateLang] = useState('es')
  const [translateBusy, setTranslateBusy] = useState(false)
  const [translateNote, setTranslateNote] = useState<string | null>(null)
  // Round 4 — text-to-speech.
  const [ttsVoices, setTtsVoices] = useState<string[] | null>(null)
  const [ttsVoice, setTtsVoice] = useState('')
  const [ttsBusy, setTtsBusy] = useState(false)
  const [ttsNote, setTtsNote] = useState<string | null>(null)
  const [ttsNotConfigured, setTtsNotConfigured] = useState(false)
  // Round 4 — SFX library.
  const [sfxQuery, setSfxQuery] = useState('')
  const [sfxCategory, setSfxCategory] = useState('')
  const [sfxResults, setSfxResults] = useState<MusicTrackItem[]>([])
  const [sfxSearching, setSfxSearching] = useState(false)
  const [sfxError, setSfxError] = useState<string | null>(null)
  const [addingSfxId, setAddingSfxId] = useState<string | null>(null)
  // Round 4 — templates gallery.
  const [templateCategory, setTemplateCategory] = useState<string>('All')
  const [userTemplates, setUserTemplates] = useState<UserTemplate[]>([])
  const [newTemplateName, setNewTemplateName] = useState('')
  const [newTemplateCategory, setNewTemplateCategory] = useState<string>('Cinematic')
  const [templateNote, setTemplateNote] = useState<string | null>(null)
  // Round 4 — shapes.
  const [shapeFill, setShapeFill] = useState('#7C3AED')
  const [shapeStroke, setShapeStroke] = useState('#ffffff')
  const [shapeOpacity, setShapeOpacity] = useState(0.9)
  // Round 4 — crop box (local draft while dragging; committed on release).
  const [cropActive, setCropActive] = useState(false)
  const [cropDraft, setCropDraft] = useState<SegmentCrop | null>(null)
  // Round 4 — export dialog + history + poster picker.
  const [showExport, setShowExport] = useState(false)
  const [exportFps, setExportFps] = useState<ExportFps>(30)
  const [exportQuality, setExportQuality] = useState<ExportQuality>('recommended')
  const [exportRes, setExportRes] = useState<360 | 480 | 720 | 1080>(720)
  const [exportAudioOnly, setExportAudioOnly] = useState(false)
  const [exportNoAudio, setExportNoAudio] = useState(false)
  const [exportHistory, setExportHistory] = useState<ExportRecord[]>([])
  const exportHistoryRef = useRef<ExportRecord[]>([])
  const [posterBusy, setPosterBusy] = useState(false)
  const [posterNote, setPosterNote] = useState<string | null>(null)
  const [posterCandidates, setPosterCandidates] = useState<PosterCandidate[] | null>(null)
  // Round 5 — preview playback speed (item 43) + clip info (46).
  const [previewSpeed, setPreviewSpeed] = useState(1)
  const previewSpeedRef = useRef(1)
  const [clipProbe, setClipProbe] = useState<VideoProbe | null>(null)
  const [probeBusy, setProbeBusy] = useState(false)
  const [probeNote, setProbeNote] = useState<string | null>(null)
  // Round 5 — background-replacement images (item 8): segment
  // bgImageId -> File, plus loaded <img> elements for the preview.
  const [bgImageFiles, setBgImageFiles] = useState<Map<string, File>>(new Map())
  const segBgImageElsRef = useRef(new Map<string, HTMLImageElement>())
  const bgSegInputRef = useRef<HTMLInputElement>(null)
  const bgSegTargetRef = useRef<string | null>(null)
  // Round 5 — multi-cam angle B (item 12): file id -> File + URL.
  const [camFiles, setCamFiles] = useState<Map<string, File>>(new Map())
  const [camUrls, setCamUrls] = useState<Map<string, string>>(new Map())
  const camVideoRef = useRef<HTMLVideoElement>(null)
  const camInputRef = useRef<HTMLInputElement>(null)
  // Round 5 — nested sequences (item 11): the segment being edited in place.
  const [nestedViewId, setNestedViewId] = useState<string | null>(null)
  // Round 5 — motion tracking (item 1) + mask picking (item 3).
  const [trackingBusy, setTrackingBusy] = useState(false)
  const [trackingNote, setTrackingNote] = useState<string | null>(null)
  const [trackPickMode, setTrackPickMode] = useState(false)
  const [maskPickMode, setMaskPickMode] = useState(false)
  const [maskTarget, setMaskTarget] = useState<'segment' | 'text' | 'sticker' | 'pip'>('segment')
  // Round 5 — colour grade backend + scopes (items 17, 20).
  const gradeResultRef = useRef<ColourGradeResult | null>(null)
  const [gradeBackend, setGradeBackend] = useState<string | null>(null)
  // LUT fix — last backend synced into state (drawPreview syncs it so
  // the status line is right even with scopes off; the scopes interval
  // was the only refresher before, so the line read "no grade applied
  // yet" forever once a LUT was picked).
  const gradeBackendRef = useRef<string | null>(null)
  const [histData, setHistData] = useState<HistogramData | null>(null)
  const [scopesOn, setScopesOn] = useState(false)
  const [waveData, setWaveData] = useState<number[] | null>(null)
  const [scopesNote, setScopesNote] = useState<string | null>(null)
  const videoAnalyserRef = useRef<AnalyserNode | null>(null)
  const videoAudioCtxRef = useRef<AudioContext | null>(null)
  // Round 5 — mastering (item 6) + peak meters (item 40).
  const [masteringMeasured, setMasteringMeasured] = useState<LoudnessMeasurement | null>(null)
  const [masteringBusy, setMasteringBusy] = useState(false)
  const [masteringNote, setMasteringNote] = useState<string | null>(null)
  const [mixLufs, setMixLufs] = useState<number | null>(null)
  const metersRef = useRef(new Map<string, PeakMeter>())
  const [meterLevels, setMeterLevels] = useState<Map<string, number>>(new Map())
  const [metersOn, setMetersOn] = useState(false)
  const [metersNote, setMetersNote] = useState<string | null>(null)
  // Round 5 — presets store (items 13, 59).
  const [effectPresets, setEffectPresets] = useState<EffectPreset[]>([])
  const [presetName, setPresetName] = useState('')
  const [rampPresets, setRampPresets] = useState<SpeedRampPreset[]>([])
  const [rampName, setRampName] = useState('')
  // Round 5 — beat-synced transitions (item 38): transition type used
  // when placing transitions on detected beats.
  const [beatTransitionType, setBeatTransitionType] = useState<TransitionType>('dissolve')
  // Round 5 — project file / sharing / versions / autosave (26–30).
  const [projectVersions, setProjectVersions] = useState<ProjectVersion[]>([])
  const [autosaveAt, setAutosaveAt] = useState<string | null>(null)
  const [shareNote, setShareNote] = useState<string | null>(null)
  const [versionsOpen, setVersionsOpen] = useState(false)
  const projectImportRef = useRef<HTMLInputElement>(null)
  const pendingAppliedRef = useRef(false)
  const [pendingNote, setPendingNote] = useState<string | null>(null)
  // Round 5 — render queue / GIF / batch / snapshot (49–54).
  const [renderQueue, setRenderQueue] = useState<RenderQueue>(() => createRenderQueue())
  const [queueRunning, setQueueRunning] = useState(false)
  const [gifBusy, setGifBusy] = useState(false)
  const [gifNote, setGifNote] = useState<string | null>(null)
  const [batchBusy, setBatchBusy] = useState(false)
  const [batchNote, setBatchNote] = useState<string | null>(null)
  const [snapshotNote, setSnapshotNote] = useState<string | null>(null)
  // Round 5 — import from link (58) + silence highlights (39).
  const [linkUrl, setLinkUrl] = useState('')
  const [linkBusy, setLinkBusy] = useState(false)
  const [linkNote, setLinkNote] = useState<string | null>(null)
  const [silenceHl, setSilenceHl] = useState<{ start: number; end: number; label: string }[] | null>(null)
  const [silenceHlBusy, setSilenceHlBusy] = useState(false)
  // Round 5 — word-level captions (7) + transcript (31) + auto edit (14).
  const [capWordSel, setCapWordSel] = useState<{ overlayId: string; wordIndex: number } | null>(null)
  const [transcriptSel, setTranscriptSel] = useState<Set<string>>(new Set())
  const [autoEditBusy, setAutoEditBusy] = useState(false)
  const [autoEditNote, setAutoEditNote] = useState<string | null>(null)
  // Round 5 — per-face reframe (10) + speaker zoom (60) + TTS preview (35).
  const [facePanBusy, setFacePanBusy] = useState(false)
  const [facePanNote, setFacePanNote] = useState<string | null>(null)
  const [speakerZoomBusy, setSpeakerZoomBusy] = useState(false)
  const [speakerZoomNote, setSpeakerZoomNote] = useState<string | null>(null)
  const [ttsPreviewBusy, setTtsPreviewBusy] = useState<string | null>(null)
  const [ttsPreviewNote, setTtsPreviewNote] = useState<string | null>(null)
  // Round 5 — adjustment layers (4) + LUT import (5) + curves/HSL (18–19).
  const [adjStart, setAdjStart] = useState(0)
  const [adjEnd, setAdjEnd] = useState(2)
  const [adjFilter, setAdjFilter] = useState<FilterId>('none')
  const [adjLut, setAdjLut] = useState('')
  const [lutFileNote, setLutFileNote] = useState<string | null>(null)
  const [curveChannel, setCurveChannel] = useState<'r' | 'g' | 'b'>('r')
  const [hslBand, setHslBand] = useState<HslBandId>('red')
  // Round 4 — project picker.
  const [pickerQuery, setPickerQuery] = useState('')
  const [pickerSort, setPickerSort] = useState<'newest' | 'oldest' | 'title' | 'duration'>('newest')
  const [storageInfo, setStorageInfo] = useState<{ usage: number; quota: number } | null>(null)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameValue, setRenameValue] = useState('')
  // Round 4 — audio peaks for normalization (track id -> gain factor).
  const normGainRef = useRef(new Map<string, number>())
  const [normBusyId, setNormBusyId] = useState<string | null>(null)
  // Round 4 — per-track duck smoothing (track id -> current duck factor).
  const duckRef = useRef(new Map<string, number>())
  // Round 4 — video keyframe panel selection.
  const [selectedVideoKf, setSelectedVideoKf] = useState<number | null>(null)
  // Round 4 — sticker library category.
  const [stickerCategory, setStickerCategory] = useState<'emoji' | 'shapes' | 'arrows' | 'badges'>('emoji')
  // Round 4 — custom font upload.
  const customFontInputRef = useRef<HTMLInputElement>(null)
  const [customFontNote, setCustomFontNote] = useState<string | null>(null)
  // Round 4 — voiceover re-record target (null = new voiceover).
  const reRecordTrackIdRef = useRef<string | null>(null)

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
  // Round 4 — split-screen second video element + wall-clock driver.
  const splitVideoRef = useRef<HTMLVideoElement>(null)
  const splitTickRef = useRef<number | null>(null)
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

  // Round 4 — effective timeline zoom (item 2): pxPerSecond 0 = fit
  // the whole timeline into the measured scroller width.
  const effPx =
    pxPerSecond > 0
      ? pxPerSecond
      : total > 0 && timelineWidth > 0
        ? timelineWidth / total
        : 40

  const setPlayhead = useCallback((t: number) => {
    playheadRef.current = t
    setPlayheadState(t)
  }, [])

  useEffect(() => {
    editRef.current = edit
  }, [edit])

  // Round 4 — mirrors so stable callbacks (keyboard shortcuts,
  // pointer-drag releases) always see the latest values.
  useEffect(() => {
    selectionRef.current = selection
  }, [selection])
  useEffect(() => {
    multiIdsRef.current = multiIds
  }, [multiIds])
  useEffect(() => {
    clipboardRef.current = clipboard
  }, [clipboard])
  useEffect(() => {
    exportHistoryRef.current = exportHistory
  }, [exportHistory])

  // Round 4 — start a fresh history the first time an edit loads.
  useEffect(() => {
    if (edit && !historyRef.current) {
      historyRef.current = createHistory(edit)
      setCanUndo(false)
      setCanRedo(false)
    }
  }, [edit])

  // Round 4 — revoke in-session export blob URLs when the tab closes.
  useEffect(() => {
    return () => {
      for (const r of exportHistoryRef.current) URL.revokeObjectURL(r.url)
    }
  }, [])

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
    // Round 4 — fresh history / selection / crop for the new project.
    historyRef.current = null
    setCanUndo(false)
    setCanRedo(false)
    setMultiIds([])
    setClipboard(null)
    setCropActive(false)
    setCropDraft(null)
    setSilenceRegions(null)
    setSceneCandidates(null)
    setCaptionIds(new Set())
    // Round 5 — fresh per-project state.
    pendingAppliedRef.current = false
    setNestedViewId(null)
    setClipProbe(null)
    setSilenceHl(null)
    setBgImageFiles(new Map())
    setCamFiles(new Map())
    setRenderQueue(createRenderQueue())
    setProjectVersions([])
    setAutosaveAt(null)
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

  // Round 5 — pending handoffs from the new pages (items 21–25):
  // the Templates / Effects / Audio Library / Export Presets pages
  // store a key and open the editor; the editor reads + clears it
  // once the edit exists and applies it, with a note either way.
  // Keys are only read when an edit is loaded, so they survive
  // the project picker when no project is open yet.
  useEffect(() => {
    if (!edit || !project || pendingAppliedRef.current) return
    pendingAppliedRef.current = true
    const notes: string[] = []
    // Pending template: a plain string id (Templates page stores
    // the id itself). Built-in first, then the user's saved ones.
    try {
      const raw = window.localStorage.getItem('magician-clipper.pending-template')
      if (raw) {
        window.localStorage.removeItem('magician-clipper.pending-template')
        let id = raw
        try {
          const parsed: unknown = JSON.parse(raw)
          if (parsed && typeof parsed === 'object' && typeof (parsed as { templateId?: unknown }).templateId === 'string') {
            id = (parsed as { templateId: string }).templateId
          }
        } catch {
          // Plain id string, not JSON.
        }
        const builtin = EDIT_TEMPLATES.find((t) => t.id === id)
        const user = !builtin ? loadUserTemplates().find((t) => t.id === id) : undefined
        if (builtin) {
          patchEdit((prev) => applyTemplate(prev, id))
          notes.push(`Template “${builtin.label}” applied.`)
        } else if (user) {
          applyUserTemplate(user)
          notes.push(`Your template “${user.name}” applied.`)
        } else {
          notes.push(`Template “${id}” was not found — nothing applied.`)
        }
      }
    } catch {
      // Storage unavailable — the key simply stays unread.
    }
    // Pending effect: JSON {kind, id} (Effects store page).
    try {
      const pending = readPendingEffect()
      if (pending) {
        const before = editRef.current
        if (before) {
          const next = applyPendingEffectToEdit(before, pending)
          if (next !== before) {
            patchEdit(() => next)
            notes.push(`Effect “${pending.id}” (${pending.kind}) applied to the pieces.`)
          } else {
            notes.push(`Effect “${pending.id}” is not recognised — nothing applied.`)
          }
        }
      }
    } catch {
      // Ignore a malformed pending effect.
    }
    // Pending audio: JSON {kind, track} (Audio Library page);
    // the track carries the direct audio_url to fetch.
    // The key is removed only once the download settles (success or
    // failure) — a tab closed mid-download retries on the next mount
    // instead of losing the track (smoke finding, round 5).
    try {
      const rawAudio = window.localStorage.getItem('magician-clipper.pending-audio')
      if (rawAudio) {
        const parsed = JSON.parse(rawAudio) as { kind?: string; track?: MusicTrackItem }
        const track = parsed?.track
        if (track?.audio_url) {
          void fetch(track.audio_url)
            .then((res) => {
              if (!res.ok) throw new Error(`HTTP ${res.status}`)
              return res.blob()
            })
            .then((blob) => {
              const file = new File([blob], `${track.title || 'library-track'}.mp3`, { type: blob.type || 'audio/mpeg' })
              addMusicTrackFile(file, {
                kind: parsed.kind === 'sfx' ? 'sfx' : 'music',
                name: track.title,
                category: parsed.kind === 'sfx' ? 'other' : undefined,
              })
              setPendingNote((prev) => (prev ? `${prev} ` : '') + `Added “${track.title}” from the audio library.`)
            })
            .catch(() => {
              setPendingNote((prev) => (prev ? `${prev} ` : '') + `Could not download “${track.title ?? 'the library track'}” — its server did not allow the download.`)
            })
            .finally(() => {
              window.localStorage.removeItem('magician-clipper.pending-audio')
            })
        } else {
          window.localStorage.removeItem('magician-clipper.pending-audio')
          notes.push('The pending audio track had no audio file — nothing added.')
        }
      }
    } catch {
      // Malformed pending audio: drop it so it does not retry forever.
      window.localStorage.removeItem('magician-clipper.pending-audio')
    }
    // Pending export preset: JSON {fps, resolution, quality, withAudio}.
    try {
      const rawPreset = window.localStorage.getItem('magician-clipper.pending-export-preset')
      if (rawPreset) {
        window.localStorage.removeItem('magician-clipper.pending-export-preset')
        const preset = JSON.parse(rawPreset) as {
          name?: string
          fps?: number
          resolution?: number
          quality?: string
          withAudio?: boolean
        }
        if (preset.fps === 24 || preset.fps === 30) setExportFps(preset.fps)
        if (preset.resolution === 360 || preset.resolution === 480 || preset.resolution === 720 || preset.resolution === 1080) {
          setExportRes(preset.resolution)
        }
        if (preset.quality === 'lower' || preset.quality === 'recommended' || preset.quality === 'higher') {
          setExportQuality(preset.quality)
        }
        if (preset.withAudio === false) setExportNoAudio(true)
        notes.push(`Export preset “${preset.name ?? 'custom'}” loaded into the export dialog.`)
        setShowExport(true)
      }
    } catch {
      // Ignore a malformed pending export preset.
    }
    if (notes.length > 0) setPendingNote(notes.join(' '))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [edit, project])

  // Round 5 — autosave (item 29): 3 s after the last edit change,
  // save the draft + a version snapshot; "Save now" does the same
  // at once. Snapshots de-duplicate identical edits.
  useEffect(() => {
    if (!edit || !projectId) return
    const timer = window.setTimeout(() => {
      const cur = editRef.current ?? edit
      const { savedAt } = autosaveProject(projectId, cur)
      setAutosaveAt(savedAt)
      setProjectVersions(listProjectVersions(projectId))
    }, 3000)
    return () => window.clearTimeout(timer)
  }, [edit, projectId])

  // Round 5 — autosave flush on tab close/hide (smoke finding): the
  // 3 s debounce above loses any edit made just before the tab closes,
  // so save the current edit synchronously when the page hides.
  useEffect(() => {
    if (!projectId) return
    const flush = () => {
      const cur = editRef.current
      if (!cur) return
      try {
        autosaveProject(projectId, cur)
      } catch {
        // Ignore storage errors on unload.
      }
    }
    window.addEventListener('pagehide', flush)
    return () => window.removeEventListener('pagehide', flush)
  }, [projectId])

  // Round 5 — last autosave time + version list for this project.
  useEffect(() => {
    if (!projectId) return
    setAutosaveAt(lastAutosaveAt(projectId))
    setProjectVersions(listProjectVersions(projectId))
  }, [projectId])

  // Round 5 — Colour tab scopes (item 20): refresh the histogram /
  // waveform + grade backend while the tab is open and scopes are on.
  useEffect(() => {
    if (tool !== 'colour' || !scopesOn) return
    const id = window.setInterval(() => {
      const canvas = previewCanvasRef.current
      if (canvas) {
        try {
          setHistData(computeHistogram(canvas))
        } catch {
          // Canvas unreadable — keep the last histogram.
        }
        const analyser = videoAnalyserRef.current
        if (analyser) {
          try {
            setWaveData(computeWaveform(analyser))
          } catch {
            // Keep the last waveform.
          }
        }
      }
      setGradeBackend(gradeResultRef.current?.backend ?? null)
    }, 500)
    return () => window.clearInterval(id)
  }, [tool, scopesOn])

  // Round 5 — keep the preview-speed mirror in step.
  useEffect(() => {
    previewSpeedRef.current = previewSpeed
  }, [previewSpeed])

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
        // Round 4 (item 62): keep the first frame as the project's
        // picker thumbnail (once — never overwrite a captured one).
        if (project && !project.thumbnail && captured.length > 0) {
          updateProject(project.id, { thumbnail: captured[0] })
        }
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

  // LUT fix — mirror the last grade run's backend into state (only
  // when it changes, so the preview loop never re-renders every frame).
  const syncGradeBackend = useCallback(() => {
    const backend = gradeResultRef.current?.backend ?? null
    if (backend !== gradeBackendRef.current) {
      gradeBackendRef.current = backend
      setGradeBackend(backend)
    }
  }, [])

  // Size the preview canvas to the chosen ratio (720p long edge) and
  // draw the current frame.
  const drawPreview = useCallback(() => {
    const canvas = previewCanvasRef.current
    const hiddenV = hiddenVideoRef.current
    const e = editRef.current
    if (!canvas || !hiddenV || !e) return
    // Round 5 — multi-cam (item 12): angle B previews from its own
    // video element when one is loaded; audio always stays on angle A.
    const camAngle = camAngleAt(e, playheadRef.current)
    const v =
      camAngle === 'b' && camVideoRef.current && camVideoRef.current.readyState >= 2
        ? camVideoRef.current
        : hiddenV
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const totalDur = editDuration(e)
    if (totalDur <= 0) return
    // Round 4 — split screen (item 28): both halves through the same
    // helper the export uses; only for exactly two normal segments
    // (the export falls back to the sequential render otherwise).
    if (
      (e.splitScreen ?? 'none') !== 'none' &&
      e.segments.length === 2 &&
      !isFrozenSegment(e.segments[0]) &&
      !e.segments[0].reversed &&
      !isFrozenSegment(e.segments[1]) &&
      !e.segments[1].reversed
    ) {
      const [seg0, seg1] = e.segments
      const pos0 = Math.max(0, Math.min(segmentTimelineLength(seg0), playheadRef.current))
      const pos1 = Math.max(0, Math.min(segmentTimelineLength(seg1), playheadRef.current))
      const sv = splitVideoRef.current
      if (Math.abs(v.currentTime - segmentSourceAt(seg0, pos0)) > 0.3) {
        v.currentTime = segmentSourceAt(seg0, pos0)
      }
      if (sv && Math.abs(sv.currentTime - segmentSourceAt(seg1, pos1)) > 0.3) {
        sv.currentTime = segmentSourceAt(seg1, pos1)
      }
      drawSplitScreen(
        ctx,
        v,
        e,
        playheadRef.current,
        { width: canvas.width, height: canvas.height },
        sv ? { secondVideo: sv } : undefined,
      )
      gradeResultRef.current = applyFrameGradeToCanvas(canvas, e, playheadRef.current)
      syncGradeBackend()
      if (e.safeAreaPreset) {
        drawSafeAreaGuides(ctx, e.safeAreaPreset, canvas.width, canvas.height)
      }
      return
    }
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
      // Round 4 — canvas background + background image + stabilization
      // ride the same options the export uses (same helper, same frame).
      canvasBg: e.canvasBg ?? DEFAULT_CANVAS_BG,
      bgImage: bgImageEl,
      stabilizeOffset: stabOffsetAt(active.segment.id, posInSeg),
      // Round 5 — background-replacement image (item 8), drawn
      // behind the cutout person instead of black.
      cutoutBgImage: segForBg.bgImageId
        ? (segBgImageElsRef.current.get(segForBg.bgImageId) ?? null)
        : null,
    }
    // Round 4 — while the crop box is open, draw the full source
    // frame so the box shows where the crop sits (item 4).
    const segForDraw =
      cropActive && selectedSegment && active.segment.id === selectedSegment.id
        ? { ...active.segment, crop: { x: 0, y: 0, w: 1, h: 1 } }
        : active.segment
    const transition = active.segment.transition
    const inTransitionWindow =
      active.index > 0 &&
      transition &&
      transition.type !== 'none' &&
      posInSeg < transition.duration
    drawVideoFrame(
      ctx,
      v,
      segForDraw,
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
    // Round 5 — colour grade + safe-area guides run on the composed
    // preview frame through the same shared helpers the export uses
    // (items 4–5, 17–19, 56), so preview and export match.
    gradeResultRef.current = applyFrameGradeToCanvas(canvas, e, playheadRef.current)
    syncGradeBackend()
    if (e.safeAreaPreset) {
      drawSafeAreaGuides(ctx, e.safeAreaPreset, canvas.width, canvas.height)
    }
  }, [syncGradeBackend])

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

  // Round 4 — text-to-speech voice list (item 10): loaded once. The
  // endpoint also reports whether the Gemini key is set, so Generate
  // is disabled up front with the honest note when it is not — the
  // user never has to click Generate to discover TTS is blocked.
  // An empty list with geminiConfigured null means the endpoint is
  // unreachable, not that TTS is unconfigured.
  useEffect(() => {
    let cancelled = false
    void listTtsVoices()
      .then((result) => {
        if (cancelled) return
        setTtsVoices(result.voices)
        if (result.voices.length > 0) setTtsVoice(result.voices[0])
        if (result.geminiConfigured === false) setTtsNotConfigured(true)
      })
      .catch(() => {
        if (!cancelled) setTtsVoices([])
      })
    return () => {
      cancelled = true
    }
  }, [])

  // Round 4 — load the canvas background image file into an <img>
  // for the preview (the export receives the File itself).
  useEffect(() => {
    if (!bgImageFile) {
      setBgImageEl(null)
      return
    }
    let cancelled = false
    const url = URL.createObjectURL(bgImageFile)
    const img = new Image()
    img.onload = () => {
      if (!cancelled) setBgImageEl(img)
    }
    img.onerror = () => {
      if (!cancelled) setBgImageEl(null)
    }
    img.src = url
    return () => {
      cancelled = true
      URL.revokeObjectURL(url)
    }
  }, [bgImageFile])

  // Round 4 — a new selection starts with a fresh crop draft.
  useEffect(() => {
    setCropDraft(null)
  }, [selection?.id])

  // Round 4 — storage usage for the project picker (item 64):
  // re-estimated whenever the picker is showing.
  useEffect(() => {
    if (projectId) return
    let cancelled = false
    if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
      void navigator.storage
        .estimate()
        .then((est) => {
          if (!cancelled) setStorageInfo({ usage: est.usage ?? 0, quota: est.quota ?? 0 })
        })
        .catch(() => undefined)
    }
    return () => {
      cancelled = true
    }
  }, [projectId, projects.length])

  // Round 4 — templates gallery (items 51–53): refresh the saved
  // user templates whenever the Templates tab opens.
  useEffect(() => {
    if (tool === 'templates') refreshUserTemplates()
    // Round 5 — preset stores (items 13, 59) refresh when opened.
    if (tool === 'transitions' || tool === 'filters' || tool === 'edit') refreshPresets()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tool])

  // Round 4 — measure the timeline scroller so "fit" zoom knows the
  // width available (item 2).
  useEffect(() => {
    const el = timelineScrollRef.current
    if (!el) return
    const update = () => setTimelineWidth(el.clientWidth)
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [projectId, edit !== null])

  // Round 4 — keep the snap tolerance (snapTime) reading the current zoom.
  useEffect(() => {
    effPxRef.current = effPx
  }, [effPx])

  // Round 4 — keyboard shortcuts (item 1). Never fire while typing
  // in an input / textarea / select or a contentEditable element.
  // The handler reads refs only, so the empty dependency list is
  // safe: every function it calls works off editRef / selectionRef.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      const tag = target?.tagName
      if (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        target?.isContentEditable
      ) {
        return
      }
      const mod = e.ctrlKey || e.metaKey
      if (mod && (e.key === 'z' || e.key === 'Z')) {
        e.preventDefault()
        if (e.shiftKey) redoEdit()
        else undoEdit()
        return
      }
      if (mod && (e.key === 'y' || e.key === 'Y')) {
        e.preventDefault()
        redoEdit()
        return
      }
      if (mod && (e.key === 'c' || e.key === 'C')) {
        if (selectionRef.current?.kind === 'segment' || multiIdsRef.current.length > 0) {
          e.preventDefault()
          copySelectedSegments()
        }
        return
      }
      if (mod && (e.key === 'v' || e.key === 'V')) {
        if (clipboardRef.current) {
          e.preventDefault()
          pasteSegments()
        }
        return
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (!selectionRef.current) return
        e.preventDefault()
        deleteSelection()
        return
      }
      if ((e.key === 's' || e.key === 'S') && !mod) {
        e.preventDefault()
        splitAtPlayhead()
        return
      }
      if (e.key === ' ' && tag !== 'BUTTON') {
        e.preventDefault()
        togglePlayRef.current()
        return
      }
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        if (tag === 'BUTTON') return
        if ((target?.getAttribute?.('role') ?? '') === 'slider') return
        e.preventDefault()
        nudgeSelection(e.key === 'ArrowLeft' ? -1 : 1)
        return
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const pauseOverlayMedia = useCallback(() => {
    for (const el of musicAudioRefs.current.values()) el.pause()
    for (const el of pipVideoRefs.current.values()) el.pause()
  }, [])

  /** Keep music + PIP elements in sync with the timeline position. */
  const syncOverlayMedia = useCallback((t: number) => {
    const e = editRef.current
    if (!e) return
    // Round 4 — solo: when any track is solo, the rest are silent
    // (same rule as the export's syncMusic).
    const anySolo = e.music.some((m) => m.solo)
    for (const track of e.music) {
      const el = musicAudioRefs.current.get(track.id)
      if (!el) continue
      const inside = t >= track.start && t < track.start + track.duration
      if (inside) {
        // Voice effect (round 3 §12) + standalone speed (round 4
        // item 42): the element plays rate× faster with pitch
        // following, so seek by the rate-scaled position.
        const rate = voiceRate(track)
        if (el.playbackRate !== rate) el.playbackRate = rate
        el.preservesPitch = false
        ensureNoiseGraph(track.id, el, track.noiseReduction ?? false)
        const want = track.sourceOffset + (t - track.start) * rate
        // Round 4 — volume keyframes + fades (musicVolumeAt, 0 when
        // muted) × ducking under voiceover/detached tracks (smoothed
        // 0.2/frame, like the export) × normalisation gain × solo.
        const local = t - track.start
        let vol = musicVolumeAt(track, local)
        if (track.ducking) {
          const target = duckFactorAt(e, t, track.id)
          const cur = duckRef.current.get(track.id) ?? 1
          const nextDuck = cur + (target - cur) * 0.2
          duckRef.current.set(track.id, nextDuck)
          vol *= nextDuck
        } else {
          duckRef.current.set(track.id, 1)
        }
        if (track.normalize) {
          vol *= normGainRef.current.get(track.id) ?? 1
          if (!normGainRef.current.has(track.id)) void ensureNormGain(track)
        }
        if (anySolo && !track.solo) vol = 0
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
      // Round 4 — split-screen playback (item 28): the playhead runs
      // on the wall clock (the two halves need two source times, so
      // the video clock cannot drive it). Both video elements stay
      // paused and are seeked to their half's source time — exactly
      // like the export, which is also silent on the video track here.
      if (
        (e.splitScreen ?? 'none') !== 'none' &&
        e.segments.length === 2 &&
        !isFrozenSegment(e.segments[0]) &&
        !e.segments[0].reversed &&
        !isFrozenSegment(e.segments[1]) &&
        !e.segments[1].reversed
      ) {
        const now = performance.now()
        const last = splitTickRef.current ?? now
        splitTickRef.current = now
        const dt = Math.min(0.1, (now - last) / 1000)
        const nextPh = ph + dt
        if (nextPh >= totalDur - 0.02) {
          finish(v, totalDur)
          return
        }
        const [seg0, seg1] = e.segments
        const pos0 = Math.max(0, Math.min(segmentTimelineLength(seg0), nextPh))
        const pos1 = Math.max(0, Math.min(segmentTimelineLength(seg1), nextPh))
        if (!v.paused) v.pause()
        v.volume = 0
        const want0 = segmentSourceAt(seg0, pos0)
        const want1 = segmentSourceAt(seg1, pos1)
        if (Math.abs(v.currentTime - want0) > 0.3) v.currentTime = want0
        const sv = splitVideoRef.current
        if (sv) {
          if (!sv.paused) sv.pause()
          if (Math.abs(sv.currentTime - want1) > 0.3) sv.currentTime = want1
        }
        if (Math.abs(nextPh - playheadRef.current) >= 0.01) setPlayhead(nextPh)
        drawPreview()
        syncOverlayMedia(nextPh)
        raf = requestAnimationFrame(tick)
        return
      }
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
      const rate = segmentSpeedAt(seg, posInSeg) * previewSpeedRef.current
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
      // Round 4 — loop region (item 23, preview only): jump back to
      // the loop start when the playhead passes the loop end.
      if (
        e.loopStart != null &&
        e.loopEnd != null &&
        e.loopEnd > e.loopStart &&
        next >= e.loopEnd
      ) {
        const target = e.loopStart
        setPlayhead(target)
        const la = segmentAt(e, Math.min(target, Math.max(0, totalDur - 0.001)))
        if (la) {
          const lpos = Math.max(0, target - segmentTimelineStart(e, la.index))
          v.currentTime = segmentSourceAt(la.segment, lpos)
          lastSegIndexRef.current = la.index
        }
        drawPreview()
        syncOverlayMedia(target)
        raf = requestAnimationFrame(tick)
        return
      }
      if (next >= totalDur - 0.02) {
        finish(v, totalDur)
        return
      }
      // Round 5 — multi-cam (item 12): the angle B element follows
      // the same clock; the hidden (angle A) element still drives
      // the playhead and the audio, which always comes from angle A.
      const camV = camVideoRef.current
      if (camV && e.camAngles?.bFileId) {
        if (camAngleAt(e, next) === 'b') {
          const camPos = Math.max(0, next - segStart)
          const wantCam = segmentSourceAt(seg, camPos)
          if (Math.abs(camV.currentTime - wantCam) > 0.35) camV.currentTime = wantCam
          camV.volume = 0
          if (camV.paused) void camV.play().catch(() => undefined)
        } else if (!camV.paused) {
          camV.pause()
        }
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

  /** Round 4 — history (item 1). The history keeps past states; a
   * push records the NEW edit and undo returns the entry before the
   * top (per the round-4 contract). One push per user gesture:
   * slider drags and pointer drags coalesce — the first change in a
   * burst pushes immediately, later changes within 900 ms replace a
   * pending push that flushes when the burst ends, so one drag is
   * one undo step. */
  const refreshHistoryButtons = useCallback(() => {
    const h = historyRef.current
    setCanUndo(h ? historyCanUndo(h) : false)
    setCanRedo(h ? historyCanRedo(h) : false)
  }, [])

  const flushPendingHistory = useCallback(() => {
    const pending = pendingHistoryRef.current
    if (pending.timer !== null) {
      window.clearTimeout(pending.timer)
      pending.timer = null
    }
    if (pending.edit && historyRef.current) {
      historyRef.current = historyPush(historyRef.current, pending.edit)
      pending.edit = null
      lastHistoryPushRef.current = Date.now()
      refreshHistoryButtons()
    }
  }, [refreshHistoryButtons])

  const pushHistory = useCallback(
    (next: EditorEdit) => {
      const h = historyRef.current
      if (!h) return
      const now = Date.now()
      if (now - lastHistoryPushRef.current > 900) {
        if (pendingHistoryRef.current.timer !== null) {
          window.clearTimeout(pendingHistoryRef.current.timer)
          pendingHistoryRef.current.timer = null
          pendingHistoryRef.current.edit = null
        }
        historyRef.current = historyPush(h, next)
        lastHistoryPushRef.current = now
        refreshHistoryButtons()
      } else {
        pendingHistoryRef.current.edit = next
        if (pendingHistoryRef.current.timer !== null) {
          window.clearTimeout(pendingHistoryRef.current.timer)
        }
        pendingHistoryRef.current.timer = window.setTimeout(() => {
          pendingHistoryRef.current.timer = null
          flushPendingHistory()
        }, 900)
      }
    },
    [flushPendingHistory, refreshHistoryButtons],
  )

  /** Round 4 — push the CURRENT edit once (pointer-drag release). */
  const pushHistoryNow = useCallback(() => {
    const cur = editRef.current
    if (!cur || !historyRef.current) return
    if (pendingHistoryRef.current.timer !== null) {
      window.clearTimeout(pendingHistoryRef.current.timer)
      pendingHistoryRef.current.timer = null
      pendingHistoryRef.current.edit = null
    }
    historyRef.current = historyPush(historyRef.current, cur)
    lastHistoryPushRef.current = Date.now()
    refreshHistoryButtons()
  }, [refreshHistoryButtons])

  function undoEdit() {
    flushPendingHistory()
    const h = historyRef.current
    const cur = editRef.current
    if (!h || !cur) return
    const res = historyUndo(h, cur)
    if (!res.edit) return
    historyRef.current = res.history
    setEdit(res.edit)
    setSelection(null)
    setMultiIds([])
    refreshHistoryButtons()
  }

  function redoEdit() {
    flushPendingHistory()
    const h = historyRef.current
    const cur = editRef.current
    if (!h || !cur) return
    const res = historyRedo(h, cur)
    if (!res.edit) return
    historyRef.current = res.history
    setEdit(res.edit)
    setSelection(null)
    setMultiIds([])
    refreshHistoryButtons()
  }

  const patchEdit = useCallback(
    (fn: (prev: EditorEdit) => EditorEdit) => {
      const cur = editRef.current
      if (!cur) return
      const next = fn(cur)
      if (next === cur) return
      pushHistory(next)
      // Keep editRef in step synchronously so two patchEdit calls in
      // one handler both see the latest edit.
      editRef.current = next
      setEdit(next)
    },
    [pushHistory],
  )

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
        const rate = segmentSpeedAt(active.segment, posInSeg) * previewSpeedRef.current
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
    const rate = segmentSpeedAt(active.segment, posInSeg) * previewSpeedRef.current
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

  // Round 4 — keep the keyboard shortcut calling the latest togglePlay.
  useEffect(() => {
    togglePlayRef.current = togglePlay
  })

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
  // Round 4 — selected shape / music track.
  const selectedShape =
    edit && selection?.kind === 'shape'
      ? (edit.shapes ?? []).find((s) => s.id === selection.id)
      : undefined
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
    if (isLocked('video')) {
      setNotice('The video track is locked — unlock it to split this piece.')
      return
    }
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
    if (isLocked('video')) {
      setNotice('The video track is locked — unlock it to freeze this piece.')
      return
    }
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
    if (isLocked('video') || isLocked('audio')) {
      setNotice('The video or audio track is locked — unlock both to extract audio.')
      return
    }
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
      ducking: false,
      volumeKeyframes: [],
      speed: 1,
      normalize: false,
      beats: [],
      muted: false,
      locked: false,
      solo: false,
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
    if (isLocked('video')) {
      setNotice('The video track is locked — unlock it to delete this piece.')
      return
    }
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
    if (isLocked('video')) {
      setNotice('The video track is locked — unlock it to duplicate this piece.')
      return
    }
    const copy = { ...selectedSegment, id: newId() }
    patchEdit((prev) => ({
      ...prev,
      segments: prev.segments.flatMap((s) => (s.id === selectedSegment.id ? [s, copy] : [s])),
    }))
    setSelection({ kind: 'segment', id: copy.id })
  }

  function patchSelectedSegment(patch: Partial<VideoSegment>) {
    if (!selectedSegment) return
    if (isLocked('video')) {
      setNotice('The video track is locked — unlock it to change this piece.')
      return
    }
    patchEdit((prev) => ({
      ...prev,
      segments: prev.segments.map((s) => (s.id === selectedSegment.id ? { ...s, ...patch } : s)),
    }))
  }

  function patchColor(patch: Partial<ColorAdjust>) {
    if (!selectedSegment) return
    if (isLocked('video')) {
      setNotice('The video track is locked — unlock it to change this piece.')
      return
    }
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
    const pipTrack: TrackId =
      selectionRef.current?.kind === 'pip2' ? 'pip2' : 'pip'
    if (isLocked(pipTrack)) {
      setNotice(`The ${pipTrack} track is locked — unlock it to change this overlay.`)
      return
    }
    const id = selectedPipAny.id
    patchEdit((prev) => ({
      ...prev,
      pips: prev.pips.map((p) => (p.id === id ? { ...p, ...patch } : p)),
      pips2: (prev.pips2 ?? []).map((p) => (p.id === id ? { ...p, ...patch } : p)),
    }))
  }

  /** Playback rate for a music track: standalone speed × voice effect
   * (round 3 §12 + round 4 item 42). The sync math uses the combined
   * rate, mirroring the export. */
  function voiceRate(track: MusicTrack): number {
    const effect =
      VOICE_EFFECTS.find((v) => v.id === (track.voiceEffect ?? 'none'))?.rate ?? 1
    return (track.speed ?? 1) * effect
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

  /** Auto captions (round 3 §9, round 4 items 36–37): transcribe the
   * source video in the browser and add one bottom-centre caption per
   * phrase, styled by the selected caption preset. On failure nothing
   * is added and the error is shown. No fake captions ever. */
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
      // Word timings for karaoke (item 36): the model's
      // captionSegmentsToOverlays already attaches the words re-based
      // to each overlay's start. If a segment ever arrives without
      // words, karaoke stays off for it and the note says so honestly.
      const withWords = segments as (CaptionSegment & {
        words?: { start: number; end: number; text: string }[]
      })[]
      const hasWords = withWords.some((s) => s.words && s.words.length > 0)
      const base = captionSegmentsToOverlays(segments, captionPreset)
      const overlays: TextOverlay[] = base.map((b, i) => {
        const s = segments[i]
        const start = Math.min(Math.max(0, s.start), Math.max(0, total - 0.5))
        return {
          ...b,
          id: newId(),
          start,
          duration: Math.min(Math.max(0.5, s.end - s.start), Math.max(0.5, total - start)),
          x: 0.5,
          y: 0.82,
          keyframes: [],
          mask: 'none',
        }
      })
      patchEdit((prev) => ({ ...prev, texts: [...prev.texts, ...overlays] }))
      setCaptionIds((prev) => {
        const next = new Set(prev)
        for (const o of overlays) next.add(o.id)
        return next
      })
      setCapNote(
        `Added ${overlays.length} auto caption${overlays.length === 1 ? '' : 's'} from the video's speech.` +
          (hasWords
            ? ' Word timings are attached, so karaoke highlight works on them.'
            : ' Word timings are not supplied by the caption engine yet, so karaoke highlight is off for these captions.'),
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
    if (isLocked('text')) {
      setNotice('The text track is locked — unlock it to add text.')
      return
    }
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
      // Round 4 — new text controls (items 33–38), defaults per contract.
      strokeWidth: 0.08,
      shadow: 0,
      letterSpacing: 0,
      align: 'center',
      lineHeight: 1.15,
      curve: 'none',
      bgShape: 'none',
    }
    patchEdit((prev) => ({ ...prev, texts: [...prev.texts, overlay] }))
    setSelection({ kind: 'text', id: overlay.id })
    setTool('text')
    setNewText('')
  }

  function patchSelectedText(patch: Partial<TextOverlay>) {
    if (!selectedText) return
    if (isLocked('text')) {
      setNotice('The text track is locked — unlock it to change this text.')
      return
    }
    patchEdit((prev) => ({
      ...prev,
      texts: prev.texts.map((t) => (t.id === selectedText.id ? { ...t, ...patch } : t)),
    }))
  }

  function addSticker(glyph: string) {
    if (!edit) return
    if (isLocked('stickers')) {
      setNotice('The stickers track is locked — unlock it to add a sticker.')
      return
    }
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
      animation: 'none',
    }
    patchEdit((prev) => ({ ...prev, stickers: [...prev.stickers, overlay] }))
    setSelection({ kind: 'sticker', id: overlay.id })
  }

  function patchSelectedSticker(patch: Partial<StickerOverlay>) {
    if (!selectedSticker) return
    if (isLocked('stickers')) {
      setNotice('The stickers track is locked — unlock it to change this sticker.')
      return
    }
    patchEdit((prev) => ({
      ...prev,
      stickers: prev.stickers.map((s) => (s.id === selectedSticker.id ? { ...s, ...patch } : s)),
    }))
  }

  /** Snapshot the selected overlay's current visual state as a
   * keyframe at the playhead (t = playhead position inside the
   * overlay, 0..1). A keyframe already at that time is replaced. */
  function addKeyframe(kind: 'text' | 'sticker') {
    if (isLocked(kind === 'text' ? 'text' : 'stickers')) {
      setNotice(`The ${kind === 'text' ? 'text' : 'stickers'} track is locked — unlock it to add a keyframe.`)
      return
    }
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
    if (isLocked(kind === 'text' ? 'text' : 'stickers')) {
      setNotice(`The ${kind === 'text' ? 'text' : 'stickers'} track is locked — unlock it to delete a keyframe.`)
      return
    }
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
    // Reads selectionRef so the keyboard Delete path (which runs from a
    // stable listener) deletes the current selection, not a stale one.
    const sel = selectionRef.current
    if (!sel) return
    if (sel.kind === 'text') {
      patchEdit((prev) => ({ ...prev, texts: prev.texts.filter((t) => t.id !== sel.id) }))
    } else if (sel.kind === 'sticker') {
      patchEdit((prev) => ({ ...prev, stickers: prev.stickers.filter((s) => s.id !== sel.id) }))
    } else if (sel.kind === 'shape') {
      patchEdit((prev) => ({ ...prev, shapes: (prev.shapes ?? []).filter((s) => s.id !== sel.id) }))
    } else if (sel.kind === 'pip') {
      const id = sel.id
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
    } else if (sel.kind === 'pip2') {
      const id = sel.id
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
    } else if (sel.kind === 'music') {
      const id = sel.id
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


  /* ---------------- Round 4 helpers & actions ---------------- */

  // Round 4 — extra refs used by the new actions.
  const measureCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const suppressClickRef = useRef(false)

  /** Round 4 — is this track locked against edits (item 22)? Music
   * tracks carry `locked` on the model; other tracks use UI state. */
  function isLocked(track: TrackId, musicId?: string): boolean {
    if (track === 'audio' && musicId) {
      const t = editRef.current?.music.find((m) => m.id === musicId)
      return t?.locked ?? false
    }
    return lockedTracks.has(track)
  }

  function toggleTrackLock(track: TrackId) {
    setLockedTracks((prev) => {
      const next = new Set(prev)
      if (next.has(track)) next.delete(track)
      else next.add(track)
      return next
    })
  }

  /** Round 4 — snap a timeline time to the playhead / segment edges /
   * beat markers / markers within 8 px (item 2). */
  function snapTime(t: number): number {
    const e = editRef.current
    if (!e) return t
    const tol = 8 / Math.max(1, effPxRef.current)
    const candidates: number[] = [playheadRef.current]
    let s = 0
    for (const seg of e.segments) {
      candidates.push(s, s + segmentTimelineLength(seg))
      s += segmentTimelineLength(seg)
    }
    for (const m of e.music) {
      for (const b of m.beats ?? []) candidates.push(m.start + b)
    }
    for (const mk of e.markers ?? []) candidates.push(mk.time)
    let best = t
    let bestD = tol
    for (const c of candidates) {
      const d = Math.abs(c - t)
      if (d < bestD) {
        bestD = d
        best = c
      }
    }
    return best
  }

  /** Round 4 — timeline start of segment `idx` inside an arbitrary
   * segment list (cut-on-beats / scene cuts work on a local copy). */
  function segStartIn(segments: VideoSegment[], idx: number): number {
    let t = 0
    for (let i = 0; i < idx && i < segments.length; i++) {
      t += segmentTimelineLength(segments[i])
    }
    return t
  }

  /** Round 4 — stabilization offset for the preview frame (item 11):
   * nearest-past sample, exactly like the export's
   * stabilizationOffsetFor — preview and export agree. */
  function stabOffsetAt(
    segId: string,
    posInSeg: number,
  ): { dx: number; dy: number } | undefined {
    const data = stabDataRef.current.get(segId)
    if (!data) return undefined
    const { dx, dy, times } = data
    if (times.length === 0) return undefined
    let idx = 0
    for (let i = 0; i < times.length; i++) {
      if (times[i] <= posInSeg) idx = i
      else break
    }
    return { dx: dx[idx] ?? 0, dy: dy[idx] ?? 0 }
  }

  /** Round 4 — measure text width for the arc-curve preview (item 35). */
  function measureTextWidth(text: string, fontStr: string): number {
    let c = measureCanvasRef.current
    if (!c) {
      c = document.createElement('canvas')
      measureCanvasRef.current = c
    }
    const ctx = c.getContext('2d')
    if (!ctx) return text.length * 10
    ctx.font = fontStr
    return ctx.measureText(text).width
  }

  /** Round 4 — copy / paste segments (item 20). */
  function copySelectedSegments() {
    const e = editRef.current
    if (!e) return
    const ids =
      multiIdsRef.current.length > 0
        ? multiIdsRef.current
        : selectionRef.current?.kind === 'segment'
          ? [selectionRef.current.id]
          : []
    if (ids.length === 0) return
    const copies = e.segments.filter((s) => ids.includes(s.id))
    if (copies.length === 0) return
    clipboardRef.current = copies
    setClipboard(copies)
    setNotice(
      `Copied ${copies.length} video piece${copies.length === 1 ? '' : 's'} — paste adds ${copies.length === 1 ? 'it' : 'them'} after the selected piece.`,
    )
  }

  function pasteSegments() {
    const e = editRef.current
    const clips = clipboardRef.current
    if (!e || !clips || clips.length === 0) return
    const anchorId =
      selectionRef.current?.kind === 'segment'
        ? selectionRef.current.id
        : multiIdsRef.current[multiIdsRef.current.length - 1]
    const fresh = clips.map((c) => ({ ...c, id: newId() }))
    patchEdit((prev) => {
      const idx = anchorId
        ? prev.segments.findIndex((s) => s.id === anchorId)
        : prev.segments.length - 1
      const at = idx >= 0 ? idx + 1 : prev.segments.length
      return {
        ...prev,
        segments: [...prev.segments.slice(0, at), ...fresh, ...prev.segments.slice(at)],
      }
    })
    setSelection({ kind: 'segment', id: fresh[0].id })
    setMultiIds(fresh.map((f) => f.id))
  }

  /** Round 4 — delete whatever is selected (keyboard Delete, item 1). */
  function deleteSelection() {
    const sel = selectionRef.current
    if (!sel) return
    if (sel.kind === 'segment') {
      if (multiIdsRef.current.length > 1) {
        deleteMultiSegments()
        return
      }
      const e = editRef.current
      if (!e || e.segments.length <= 1) {
        setNotice('Keep at least one piece of the video — trim it instead of deleting it.')
        return
      }
      patchEdit((prev) => ({
        ...prev,
        segments: prev.segments.filter((s) => s.id !== sel.id),
      }))
      setSelection(null)
      setMultiIds([])
      return
    }
    deleteSelectedOverlay()
  }

  /** Round 4 — arrow-key nudge (item 24): a selected video piece
   * shifts its source window by one frame (1/30 s); overlays and
   * music shift on the timeline; with no selection the playhead moves. */
  function nudgeSelection(dir: -1 | 1) {
    const e = editRef.current
    const sel = selectionRef.current
    const step = 1 / 30
    if (!e || !sel) {
      seekTo(playheadRef.current + dir * step)
      return
    }
    const dt = dir * step
    if (sel.kind === 'segment') {
      if (isLocked('video')) {
        setNotice('The video track is locked — unlock it to nudge this piece.')
        return
      }
      patchEdit((prev) => ({
        ...prev,
        segments: prev.segments.map((s) => {
          if (s.id !== sel.id || isFrozenSegment(s)) return s
          const len = s.sourceEnd - s.sourceStart
          const maxStart =
            Math.max(0, ...prev.segments.map((x) => x.sourceEnd)) - len
          const ns = Math.min(Math.max(0, s.sourceStart + dt), Math.max(0, maxStart))
          return { ...s, sourceStart: ns, sourceEnd: ns + len }
        }),
      }))
      return
    }
    if (
      (sel.kind === 'text' && isLocked('text')) ||
      (sel.kind === 'sticker' && isLocked('stickers')) ||
      (sel.kind === 'shape' && isLocked('shapes')) ||
      (sel.kind === 'pip' && isLocked('pip')) ||
      (sel.kind === 'pip2' && isLocked('pip2')) ||
      (sel.kind === 'music' && isLocked('audio', sel.id))
    ) {
      setNotice('That track is locked — unlock it to nudge this block.')
      return
    }
    const totalDur = editDuration(e)
    const shift = <T extends { id: string; start: number; duration: number }>(
      list: T[],
    ): T[] =>
      list.map((o) =>
        o.id === sel.id
          ? {
              ...o,
              start: Math.min(
                Math.max(0, o.start + dt),
                Math.max(0, totalDur - o.duration),
              ),
            }
          : o,
      )
    patchEdit((prev) => {
      if (sel.kind === 'text') return { ...prev, texts: shift(prev.texts) }
      if (sel.kind === 'sticker') return { ...prev, stickers: shift(prev.stickers) }
      if (sel.kind === 'shape') return { ...prev, shapes: shift(prev.shapes ?? []) }
      if (sel.kind === 'pip') return { ...prev, pips: shift(prev.pips) }
      if (sel.kind === 'pip2') return { ...prev, pips2: shift(prev.pips2 ?? []) }
      if (sel.kind === 'music') return { ...prev, music: shift(prev.music) }
      return prev
    })
  }

  /** Round 4 — multi-select (item 2): click selects one, Ctrl/Cmd
   * toggles, Shift selects the range from the last selected piece. */
  function onSegmentClick(seg: VideoSegment, index: number, e: React.MouseEvent) {
    if (suppressClickRef.current) {
      suppressClickRef.current = false
      return
    }
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault()
      setMultiIds((prev) =>
        prev.includes(seg.id) ? prev.filter((id) => id !== seg.id) : [...prev, seg.id],
      )
      setSelection({ kind: 'segment', id: seg.id })
      return
    }
    if (e.shiftKey && multiIdsRef.current.length > 0) {
      e.preventDefault()
      const cur = editRef.current
      const lastId = multiIdsRef.current[multiIdsRef.current.length - 1]
      const lastIdx = cur?.segments.findIndex((s) => s.id === lastId) ?? -1
      if (cur && lastIdx >= 0) {
        const [a, b] = [lastIdx, index].sort((x, y) => x - y)
        setMultiIds(cur.segments.slice(a, b + 1).map((s) => s.id))
        setSelection({ kind: 'segment', id: seg.id })
        return
      }
    }
    setMultiIds([seg.id])
    setSelection({ kind: 'segment', id: seg.id })
    const cur = editRef.current
    if (cur) seekTo(segStartIn(cur.segments, index))
  }

  function deleteMultiSegments() {
    const e = editRef.current
    if (!e) return
    const ids = multiIdsRef.current
    if (ids.length === 0) return
    if (e.segments.length - ids.length < 1) {
      setNotice('Keep at least one piece of the video — trim instead of deleting the rest.')
      return
    }
    patchEdit((prev) => ({
      ...prev,
      segments: prev.segments.filter((s) => !ids.includes(s.id)),
    }))
    setSelection(null)
    setMultiIds([])
  }

  function duplicateMultiSegments() {
    const e = editRef.current
    if (!e) return
    const ids = new Set(multiIdsRef.current)
    if (ids.size === 0) return
    const copyById = new Map<string, VideoSegment>()
    for (const s of e.segments) {
      if (ids.has(s.id)) copyById.set(s.id, { ...s, id: newId() })
    }
    if (copyById.size === 0) return
    patchEdit((prev) => ({
      ...prev,
      segments: prev.segments.flatMap((s) => {
        const copy = copyById.get(s.id)
        return copy ? [s, copy] : [s]
      }),
    }))
    const copies = [...copyById.values()]
    setMultiIds(copies.map((c) => c.id))
    setSelection({ kind: 'segment', id: copies[0].id })
  }

  /** Round 4 — merge selected pieces (item 19): only adjacent
   * segments whose source ranges touch (no gap) can merge. */
  function mergeSelectedSegments() {
    const e = editRef.current
    if (!e) return
    const idxs = multiIdsRef.current
      .map((id) => e.segments.findIndex((s) => s.id === id))
      .filter((i) => i >= 0)
      .sort((a, b) => a - b)
    if (idxs.length < 2) return
    const adjacent = idxs.every((v, i) => i === 0 || v === idxs[i - 1] + 1)
    if (!adjacent) {
      setNotice(
        'Merge needs adjacent pieces — select pieces that sit next to each other on the timeline.',
      )
      return
    }
    const contiguous = idxs.every((v, i) => {
      if (i === 0) return true
      return Math.abs(e.segments[v].sourceStart - e.segments[v - 1].sourceEnd) < 0.05
    })
    if (!contiguous) {
      setNotice(
        'These pieces are not one continuous stretch of the source video, so they cannot merge into one piece.',
      )
      return
    }
    const first = e.segments[idxs[0]]
    const last = e.segments[idxs[idxs.length - 1]]
    const merged: VideoSegment = { ...first, sourceEnd: last.sourceEnd }
    patchEdit((prev) => ({
      ...prev,
      segments: prev.segments.flatMap((s, i) =>
        i === idxs[0] ? [merged] : idxs.includes(i) ? [] : [s],
      ),
    }))
    setMultiIds([merged.id])
    setSelection({ kind: 'segment', id: merged.id })
    setNotice('Pieces merged into one.')
  }

  function applyFilterToMulti(filter: FilterId) {
    const ids = new Set(multiIdsRef.current)
    if (ids.size === 0) return
    patchEdit((prev) => ({
      ...prev,
      segments: prev.segments.map((s) => (ids.has(s.id) ? { ...s, filter } : s)),
    }))
    setNotice(`Filter applied to ${ids.size} piece${ids.size === 1 ? '' : 's'}.`)
  }

  /** Round 4 — edge-drag trim (item 15): drag a piece's left/right
   * edge to change where it starts/ends in the source video. Speed
   * curves make the px-to-source map approximate mid-piece, so the
   * average speed is used; the trim itself is exact in source time. */
  function startSegmentTrim(seg: VideoSegment, edge: 'left' | 'right', e: React.PointerEvent) {
    if (isLocked('video')) {
      setNotice('The video track is locked — unlock it to trim this piece.')
      return
    }
    if (isFrozenSegment(seg)) return
    e.preventDefault()
    e.stopPropagation()
    const cur = editRef.current
    if (!cur) return
    const startX = e.clientX
    const origStart = seg.sourceStart
    const origEnd = seg.sourceEnd
    const rect = timelineRef.current?.getBoundingClientRect()
    const totalDur = editDuration(cur)
    const pxToTimeline = rect && rect.width > 0 ? totalDur / rect.width : 0
    const avgSpeed = Math.max(0.1, segmentAverageSpeed(seg))
    const maxSource = duration ?? Math.max(0, ...cur.segments.map((x) => x.sourceEnd))
    let moved = false
    const move = (ev: PointerEvent) => {
      if (Math.abs(ev.clientX - startX) > 3) moved = true
      const dtSource = (ev.clientX - startX) * pxToTimeline * avgSpeed
      setEdit((prev) => {
        if (!prev) return prev
        return {
          ...prev,
          segments: prev.segments.map((s) => {
            if (s.id !== seg.id) return s
            if (edge === 'left') {
              const ns = Math.min(Math.max(0, origStart + dtSource), origEnd - 0.1)
              return { ...s, sourceStart: ns }
            }
            const ne = Math.min(
              Math.max(origStart + 0.1, origEnd + dtSource),
              Math.max(origStart + 0.1, maxSource),
            )
            return { ...s, sourceEnd: ne }
          }),
        }
      })
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      if (moved) {
        suppressClickRef.current = true
        pushHistoryNow()
      }
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  /** Round 4 — markers (item 21). */
  function addMarker() {
    const e = editRef.current
    if (!e) return
    const label = markerLabel.trim() || `Marker ${(e.markers ?? []).length + 1}`
    patchEdit((prev) => ({
      ...prev,
      markers: [...(prev.markers ?? []), { id: newId(), time: playheadRef.current, label }],
    }))
    setMarkerLabel('')
  }

  function deleteMarker(id: string) {
    patchEdit((prev) => ({
      ...prev,
      markers: (prev.markers ?? []).filter((m) => m.id !== id),
    }))
  }

  /** Round 4 — loop region (item 23, preview only). */
  function setLoopIn() {
    patchEdit((prev) => ({
      ...prev,
      loopStart: playheadRef.current,
      loopEnd:
        prev.loopEnd != null && prev.loopEnd > playheadRef.current ? prev.loopEnd : null,
    }))
  }

  function setLoopOut() {
    patchEdit((prev) => ({
      ...prev,
      loopEnd: playheadRef.current,
      loopStart:
        prev.loopStart != null && prev.loopStart < playheadRef.current
          ? prev.loopStart
          : null,
    }))
  }

  function clearLoop() {
    patchEdit((prev) => ({ ...prev, loopStart: null, loopEnd: null }))
  }

  /** Round 4 — beat detection on one track (item 7). */
  async function detectBeatsForTrack(track: MusicTrack) {
    if (beatBusyId) return
    const file =
      track.kind === 'detached'
        ? project
          ? getProjectFile(project.id)
          : undefined
        : musicFiles.get(track.id)
    if (!file) {
      setBeatNote('No audio file is attached to this track yet.')
      return
    }
    setBeatBusyId(track.id)
    setBeatNote('Detecting beats…')
    try {
      const res = await detectBeats(file)
      if (res.beats.length === 0) {
        setBeatNote(
          'No clear beat found in this track — the audio may be speech or ambient sound.',
        )
        return
      }
      patchEdit((prev) => ({
        ...prev,
        music: prev.music.map((m) => (m.id === track.id ? { ...m, beats: res.beats } : m)),
      }))
      setBeatNote(`Found ${res.beats.length} beats at about ${Math.round(res.bpm)} BPM.`)
    } catch (err) {
      setBeatNote(
        `Beat detection failed: ${err instanceof Error ? err.message : 'could not read the audio.'}`,
      )
    } finally {
      setBeatBusyId(null)
    }
  }

  /** Round 4 — Cut on beats (item 7): split the video at every beat
   * inside the selected track's range, with undo. */
  function cutOnBeats(track: MusicTrack) {
    const e = editRef.current
    if (!e || (track.beats ?? []).length === 0) return
    const beats = (track.beats ?? [])
      .map((b) => track.start + b)
      .filter((t) => t > 0.2 && t < total - 0.2)
      .sort((a, b) => a - b)
    if (beats.length === 0) {
      setBeatNote('No beats fall inside the timeline — move the track or detect beats first.')
      return
    }
    let segments = [...e.segments]
    let cutCount = 0
    for (const beatTime of beats) {
      let idx = -1
      for (let i = 0; i < segments.length; i++) {
        const st = segStartIn(segments, i)
        const len = segmentTimelineLength(segments[i])
        if (beatTime >= st + 0.3 && beatTime < st + len - 0.3) {
          idx = i
          break
        }
      }
      if (idx < 0) continue
      const seg = segments[idx]
      if (isFrozenSegment(seg)) continue
      const cutSource = segmentSourceAt(seg, beatTime - segStartIn(segments, idx))
      if (cutSource - seg.sourceStart < 0.3 || seg.sourceEnd - cutSource < 0.3) continue
      const second: VideoSegment = {
        ...seg,
        id: newId(),
        sourceStart: cutSource,
        transition: { type: 'none', duration: 0.5 },
      }
      const first: VideoSegment = { ...seg, sourceEnd: cutSource }
      segments = segments.flatMap((s, i) => (i === idx ? [first, second] : [s]))
      cutCount++
    }
    if (cutCount === 0) {
      setBeatNote(
        'The beats land too close to piece edges to cut there — move the track and try again.',
      )
      return
    }
    patchEdit((prev) => pruneZeroLengthSegments({ ...prev, segments }))
    setBeatNote(`Cut the video at ${cutCount} beat${cutCount === 1 ? '' : 's'}.`)
  }

  /** Round 5 — Beat-synced transitions (item 38): split the video at
   * every detected beat (all music tracks, timeline-relative) and put
   * the chosen transition on each new piece, with undo. */
  function placeBeatTransitions(): void {
    const e = editRef.current
    if (!e) return
    const beats: number[] = []
    for (const m of e.music) {
      for (const b of m.beats ?? []) beats.push(m.start + b)
    }
    const inside = beats
      .filter((t) => t > 0.2 && t < editDuration(e) - 0.2)
      .sort((a, b) => a - b)
    if (inside.length === 0) {
      setBeatNote('No beats to place transitions on — detect beats on a music track first.')
      return
    }
    const before = e.segments.length
    const next = placeTransitionsOnBeats(e, inside, beatTransitionType, 0.5)
    const placed = next.segments.filter((s) => s.transition && s.transition.type !== 'none').length
    patchEdit(() => next)
    setBeatNote(
      `Placed ${TRANSITIONS.find((t) => t.id === beatTransitionType)?.label ?? beatTransitionType} transitions on ${inside.length} beat${inside.length === 1 ? '' : 's'} (${before} → ${next.segments.length} pieces, ${placed} with a transition).`,
    )
  }

  /** Round 4 — snap a music track's start to the nearest beat of
   * another track (item 47). */
  function snapMusicStartToBeat(track: MusicTrack) {
    const e = editRef.current
    if (!e) return
    const beats: number[] = []
    for (const m of e.music) {
      if (m.id === track.id) continue
      for (const b of m.beats ?? []) beats.push(m.start + b)
    }
    if (beats.length === 0) {
      setBeatNote('No beats to snap to — detect beats on another track first.')
      return
    }
    const snapped = snapToNearestBeat(track.start, beats)
    if (Math.abs(snapped - track.start) < 0.01) {
      setBeatNote('This track already starts on a beat.')
      return
    }
    patchEdit((prev) => ({
      ...prev,
      music: prev.music.map((m) => (m.id === track.id ? { ...m, start: snapped } : m)),
    }))
    setBeatNote(`Snapped the track start to the nearest beat (${formatDuration(snapped)}).`)
  }

  /** Round 4 — find silences in the source video (item 65). */
  async function findSilencesForVideo() {
    const sourceFile = project ? getProjectFile(project.id) : undefined
    if (!sourceFile || silenceBusy) return
    setSilenceBusy(true)
    setSilenceNote('Listening for silences…')
    try {
      const regions = await findSilences(sourceFile)
      setSilenceRegions(regions)
      setSilenceNote(
        regions.length === 0
          ? 'No silences of 0.5 s or longer found in this video.'
          : `Found ${regions.length} silent stretch${regions.length === 1 ? '' : 'es'} — review them below, then cut the ones you do not want.`,
      )
    } catch (err) {
      setSilenceNote(
        `Silence detection failed: ${err instanceof Error ? err.message : 'could not read the audio.'}`,
      )
    } finally {
      setSilenceBusy(false)
    }
  }

  /** Round 4 — cut the found silences out of the video (item 65),
   * with undo. Source-time regions become timeline cuts. */
  function cutSilences() {
    const e = editRef.current
    if (!e || !silenceRegions || silenceRegions.length === 0) return
    let segments: VideoSegment[] = []
    for (const seg of e.segments) {
      if (isFrozenSegment(seg)) {
        segments.push(seg)
        continue
      }
      let pieces: { start: number; end: number }[] = [
        { start: seg.sourceStart, end: seg.sourceEnd },
      ]
      for (const r of silenceRegions) {
        const next: { start: number; end: number }[] = []
        for (const p of pieces) {
          if (r.end <= p.start || r.start >= p.end) {
            next.push(p)
            continue
          }
          if (r.start > p.start) next.push({ start: p.start, end: Math.min(r.start, p.end) })
          if (r.end < p.end) next.push({ start: Math.max(r.end, p.start), end: p.end })
        }
        pieces = next
      }
      // Drop slivers shorter than 0.2 s of source.
      pieces = pieces.filter((p) => p.end - p.start >= 0.2)
      if (pieces.length === 0) continue // the whole piece was silence
      pieces.forEach((p, i) => {
        segments.push({
          ...seg,
          id: i === 0 ? seg.id : newId(),
          sourceStart: p.start,
          sourceEnd: p.end,
          transition: i === 0 ? seg.transition : { type: 'none', duration: 0.5 },
        })
      })
    }
    if (segments.length === 0) {
      setSilenceNote(
        'Cutting these silences would remove the whole video — nothing was cut.',
      )
      return
    }
    const newTotal = segments.reduce((sum, s) => sum + segmentTimelineLength(s), 0)
    patchEdit((prev) => pruneZeroLengthSegments({ ...prev, segments }))
    setSilenceRegions(null)
    setSilenceNote(
      `Silences cut out — the timeline is now ${formatDuration(newTotal)}. Undo brings them back.`,
    )
  }

  /** Round 4 — scene detection (item 18, engine's histogram diff).
   * Cuts are shown first for review; nothing splits until confirmed. */
  async function detectScenes() {
    const sourceFile = project ? getProjectFile(project.id) : undefined
    if (!sourceFile || sceneBusy) return
    setSceneBusy(true)
    setSceneNote('Watching for scene changes…')
    try {
      const res = await detectSceneCuts(sourceFile)
      const e = editRef.current
      if (!e) return
      const timelineCuts: number[] = []
      for (const cut of res.cuts) {
        let t = 0
        for (const seg of e.segments) {
          if (!isFrozenSegment(seg) && cut >= seg.sourceStart && cut < seg.sourceEnd) {
            timelineCuts.push(t + segmentPosFromSource(seg, cut - seg.sourceStart))
            break
          }
          t += segmentTimelineLength(seg)
        }
      }
      setSceneCandidates(timelineCuts)
      setSceneNote(
        timelineCuts.length === 0
          ? 'No clear scene changes found — the video may be one continuous shot.'
          : `Found ${timelineCuts.length} possible scene change${timelineCuts.length === 1 ? '' : 's'} — check the times below, then split at the ones you want.`,
      )
    } catch (err) {
      setSceneNote(
        `Scene detection failed: ${err instanceof Error ? err.message : 'could not read the video.'}`,
      )
    } finally {
      setSceneBusy(false)
    }
  }

  function applySceneCuts() {
    const e = editRef.current
    if (!e || !sceneCandidates || sceneCandidates.length === 0) return
    let segments = [...e.segments]
    let cutCount = 0
    for (const cutTime of [...sceneCandidates].sort((a, b) => a - b)) {
      let idx = -1
      for (let i = 0; i < segments.length; i++) {
        const st = segStartIn(segments, i)
        const len = segmentTimelineLength(segments[i])
        if (cutTime >= st + 0.3 && cutTime < st + len - 0.3) {
          idx = i
          break
        }
      }
      if (idx < 0) continue
      const seg = segments[idx]
      if (isFrozenSegment(seg)) continue
      const cutSource = segmentSourceAt(seg, cutTime - segStartIn(segments, idx))
      if (cutSource - seg.sourceStart < 0.3 || seg.sourceEnd - cutSource < 0.3) continue
      const second: VideoSegment = {
        ...seg,
        id: newId(),
        sourceStart: cutSource,
        transition: { type: 'none', duration: 0.5 },
      }
      const first: VideoSegment = { ...seg, sourceEnd: cutSource }
      segments = segments.flatMap((s, i) => (i === idx ? [first, second] : [s]))
      cutCount++
    }
    if (cutCount === 0) {
      setSceneNote(
        'None of the detected changes could be split — they sit too close to piece edges.',
      )
      return
    }
    patchEdit((prev) => pruneZeroLengthSegments({ ...prev, segments }))
    setSceneCandidates(null)
    setSceneNote(`Split the video at ${cutCount} scene change${cutCount === 1 ? '' : 's'}.`)
  }

  /** Round 4 — measure camera motion for one piece (item 11). The
   * toggle stays off until data exists; a null result is reported
   * honestly and never faked into a smooth zoom. */
  async function analyseStabilization(seg: VideoSegment) {
    const sourceFile = project ? getProjectFile(project.id) : undefined
    if (!sourceFile || stabBusy) return
    setStabBusy(true)
    setStabNote('Measuring camera motion…')
    try {
      const data = await computeStabilization(sourceFile, seg)
      stabDataRef.current.set(seg.id, data)
      if (!data) {
        setStabNote(
          'Could not measure camera motion in this clip — the picture is too still or too busy to track, so stabilization stays off.',
        )
        return
      }
      setStabReadyIds((prev) => new Set(prev).add(seg.id))
      setStabNote('Camera motion measured — turn stabilization on to smooth it.')
    } catch (err) {
      stabDataRef.current.set(seg.id, null)
      setStabNote(
        `Stabilization check failed: ${err instanceof Error ? err.message : 'could not read the video.'}`,
      )
    } finally {
      setStabBusy(false)
    }
  }

  /** Round 4 — auto reframe (item 12): centre first, face when asked.
   * The crop window is stored on each segment, so preview and export
   * share the same crop path. */
  async function applyReframe(mode: 'off' | 'center' | 'face') {
    const e = editRef.current
    if (!e) return
    if (mode === 'off') {
      patchEdit((prev) => ({ ...prev, reframeMode: 'off' }))
      setReframeNote(null)
      return
    }
    if (e.ratio === 'original') {
      setReframeNote(
        'Auto reframe needs a target ratio — pick 9:16, 1:1 or another ratio first.',
      )
      return
    }
    const [rw, rh] = e.ratio.split(':').map(Number)
    if (!rw || !rh) return
    const targetRatio = rw / rh
    const v = hiddenVideoRef.current
    const sw = v?.videoWidth || project?.width || 640
    const sh = v?.videoHeight || project?.height || 360
    if (mode === 'center') {
      const win = centerReframeWindow(sw, sh, targetRatio)
      patchEdit((prev) => ({
        ...prev,
        reframeMode: 'center',
        segments: prev.segments.map((s) => ({ ...s, crop: { ...win } })),
      }))
      setReframeNote(`Framed every piece for ${e.ratio} — centred on the middle of the frame.`)
      return
    }
    const sourceFile = project ? getProjectFile(project.id) : undefined
    if (!sourceFile) {
      setReframeNote(
        'The source file is not in this browser session — re-select it to detect faces.',
      )
      return
    }
    setReframeBusy(true)
    setReframeNote('Detecting faces…')
    try {
      const mids = e.segments.map((s) => (s.sourceStart + s.sourceEnd) / 2)
      const faces = await detectFaceWindows(sourceFile, mids)
      let found = 0
      const segments = e.segments.map((s) => {
        const mid = (s.sourceStart + s.sourceEnd) / 2
        const face = faces.get(mid) ?? null
        if (face) found++
        return { ...s, crop: { ...faceReframeWindow(face, sw, sh, targetRatio) } }
      })
      patchEdit((prev) => ({ ...prev, reframeMode: 'face', segments }))
      setReframeNote(
        found > 0
          ? `Framed ${found} of ${segments.length} pieces on a face for ${e.ratio}${found < segments.length ? ' — the rest are centred (no face found there).' : '.'}`
          : `No face found in any piece — centred the framing for ${e.ratio} instead.`,
      )
    } catch (err) {
      setReframeNote(
        `Face detection failed: ${err instanceof Error ? err.message : 'the face model could not load.'} — the framing is unchanged.`,
      )
    } finally {
      setReframeBusy(false)
    }
  }

  /** Round 4 — face-aware auto zoom (item 66): a 1.6× punch-in on the
   * face in the selected piece. Left out with a note when no face is
   * found or the detector cannot load. */
  async function applyFaceZoom(seg: VideoSegment) {
    const sourceFile = project ? getProjectFile(project.id) : undefined
    if (!sourceFile) {
      setFaceZoomNote(
        'The source file is not in this browser session — re-select it to find faces.',
      )
      return
    }
    setFaceZoomNote('Looking for a face in this piece…')
    try {
      const mid = (seg.sourceStart + seg.sourceEnd) / 2
      const faces = await detectFaceWindows(sourceFile, [mid])
      const face = faces.get(mid) ?? null
      const v = hiddenVideoRef.current
      const sw = v?.videoWidth || project?.width || 640
      const sh = v?.videoHeight || project?.height || 360
      if (!face) {
        setFaceZoomNote('No face found in this piece — nothing to zoom into.')
        return
      }
      const win = facePunchInWindow(face, sw, sh, 1.6)
      patchSelectedSegment({ crop: { ...win } })
      setFaceZoomNote(
        'Zoomed in on the face in this piece — the crop is set to 1.6× around it.',
      )
    } catch (err) {
      setFaceZoomNote(
        `Face zoom is not available: ${err instanceof Error ? err.message : 'the face model could not load.'}`,
      )
    }
  }

  /** Round 4 — text-to-speech for the selected text overlay (item 10).
   * On success the speech lands as a voiceover track and the overlay
   * records its voice + track id. Never faked, never speechSynthesis. */
  async function generateTtsForText() {
    if (!selectedText || ttsBusy) return
    const text = selectedText.text.trim()
    if (!text) {
      setTtsNote('Type some text first — there is nothing to speak.')
      return
    }
    const voice = ttsVoice || ttsVoices?.[0] || ''
    if (!voice) {
      setTtsNote('No voice is available — the voice list could not be loaded from the server.')
      return
    }
    setTtsBusy(true)
    setTtsNote('Generating speech…')
    try {
      const res = await synthesizeSpeech(text.slice(0, 500), voice)
      if (!res.ok) {
        if (res.notConfigured) {
          setTtsNotConfigured(true)
          setTtsNote(
            'Text-to-speech needs the Gemini key — add it in the server settings and try again.',
          )
        } else {
          setTtsNote(`Text-to-speech failed: ${res.error}`)
        }
        return
      }
      const file = new File([res.blob], `speech-${selectedText.id.slice(0, 6)}.wav`, {
        type: 'audio/wav',
      })
      const id = newId()
      const url = URL.createObjectURL(file)
      setMusicFiles((prev) => new Map(prev).set(id, file))
      setMusicUrls((prev) => new Map(prev).set(id, url))
      const track: MusicTrack = {
        id,
        name: `Speech: ${text.slice(0, 24)}`,
        start: selectedText.start,
        duration: Math.min(
          Math.max(0.5, selectedText.duration),
          Math.max(0.5, total - selectedText.start),
        ),
        sourceOffset: 0,
        volume: 0.8,
        kind: 'voiceover',
        fadeIn: 0,
        fadeOut: 0,
        voiceEffect: 'none',
        noiseReduction: false,
        ducking: false,
        volumeKeyframes: [],
        speed: 1,
        normalize: false,
        beats: [],
        muted: false,
        locked: false,
        solo: false,
      }
      patchEdit((prev) => ({
        ...prev,
        music: [...prev.music, track],
        texts: prev.texts.map((t) =>
          t.id === selectedText.id ? { ...t, ttsVoice: voice, ttsAudioId: id } : t,
        ),
      }))
      setTtsNote(`Speech added as a voiceover track at ${formatDuration(selectedText.start)}.`)
    } catch (err) {
      setTtsNote(
        `Text-to-speech failed: ${err instanceof Error ? err.message : 'the server could not be reached.'}`,
      )
    } finally {
      setTtsBusy(false)
    }
  }

  /** Round 4 — custom font upload (item 39). */
  async function uploadCustomFont(file: File | undefined) {
    if (!file || !selectedText) return
    setCustomFontNote('Loading font…')
    try {
      const family = await registerCustomFont(file.name.replace(/\.[^.]+$/, ''), file)
      patchSelectedText({ font: 'custom', customFontFamily: family })
      setCustomFontNote(`Font “${family}” is ready — this text uses it now.`)
    } catch (err) {
      setCustomFontNote(
        `Could not load that font: ${err instanceof Error ? err.message : 'the file could not be read.'}`,
      )
    }
  }

  /** Round 4 — templates gallery (items 51–53). */
  function refreshUserTemplates() {
    try {
      setUserTemplates(loadUserTemplates())
    } catch {
      setUserTemplates([])
    }
  }

  function saveCurrentAsTemplate() {
    const e = editRef.current
    const name = newTemplateName.trim()
    if (!e || !name) {
      setTemplateNote('Give the template a name first.')
      return
    }
    try {
      const saved = saveUserTemplate(name, newTemplateCategory, e)
      setUserTemplates((prev) => [saved, ...prev])
      setNewTemplateName('')
      setTemplateNote(`Template “${name}” saved — find it under ${newTemplateCategory}.`)
    } catch (err) {
      setTemplateNote(
        `Could not save the template: ${err instanceof Error ? err.message : 'storage is unavailable.'}`,
      )
    }
  }

  function applyUserTemplate(t: UserTemplate) {
    const dur = duration ?? 0
    if (!dur) return
    // A saved template may come from a different video: clamp its
    // pieces into this video's range and drop what does not fit.
    const segments = t.edit.segments
      .map((s) => ({
        ...s,
        sourceStart: Math.min(Math.max(0, s.sourceStart), dur - 0.1),
        sourceEnd: Math.min(Math.max(s.sourceEnd, s.sourceStart + 0.1), dur),
      }))
      .filter((s) => s.sourceEnd > s.sourceStart || (s.freezeSeconds ?? 0) > 0)
    if (segments.length === 0) {
      setTemplateNote(
        'That template was saved from a different video and does not fit this one — nothing was applied.',
      )
      return
    }
    patchEdit(() => ({ ...t.edit, segments }))
    setNotice(`Template “${t.name}” applied.`)
  }

  function deleteUserTemplateById(id: string) {
    try {
      deleteUserTemplate(id)
      setUserTemplates((prev) => prev.filter((t) => t.id !== id))
    } catch {
      setTemplateNote('Could not delete that template.')
    }
  }

  /** Round 4 — clear every saved draft (item 64): all
   * `magician-clipper.editor-draft.*` keys. Projects stay; only the
   * unsaved edits go. */
  function clearAllDrafts() {
    if (
      !window.confirm(
        'Delete all saved drafts? Your projects stay, but every unsaved edit is lost.',
      )
    ) {
      return
    }
    const prefix = draftKey('')
    const keys: string[] = []
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i)
      if (k && k.startsWith(prefix)) keys.push(k)
    }
    for (const k of keys) localStorage.removeItem(k)
    if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
      void navigator.storage
        .estimate()
        .then((est) =>
          setStorageInfo({ usage: est.usage ?? 0, quota: est.quota ?? 0 }),
        )
        .catch(() => undefined)
    }
    setNotice(
      `Cleared ${keys.length} saved draft${keys.length === 1 ? '' : 's'} — projects are untouched.`,
    )
  }

  /** Round 4 — shape overlays (item 49). */
  function addShape(kind: ShapeKind) {
    if (!edit) return
    if (isLocked('shapes')) {
      setNotice('The shapes track is locked — unlock it to add a shape.')
      return
    }
    const overlay: ShapeOverlay = {
      id: newId(),
      kind,
      start: Math.min(playheadRef.current, Math.max(0, total - 3)),
      duration: Math.min(
        3,
        Math.max(0.5, total - Math.min(playheadRef.current, Math.max(0, total - 3))),
      ),
      x: 0.35,
      y: 0.35,
      w: kind === 'line' || kind === 'arrow' ? 0.3 : 0.25,
      h: kind === 'line' || kind === 'arrow' ? 0.05 : 0.2,
      fill: shapeFill,
      stroke: shapeStroke,
      strokeWidth: 2,
      opacity: shapeOpacity,
      blend: 'normal',
      mask: 'none',
      keyframes: [],
    }
    patchEdit((prev) => ({ ...prev, shapes: [...(prev.shapes ?? []), overlay] }))
    setSelection({ kind: 'shape', id: overlay.id })
  }

  function patchSelectedShape(patch: Partial<ShapeOverlay>) {
    if (!selectedShape) return
    patchEdit((prev) => ({
      ...prev,
      shapes: (prev.shapes ?? []).map((s) =>
        s.id === selectedShape.id ? { ...s, ...patch } : s,
      ),
    }))
  }

  /** Round 4 — video keyframes (item 17): capture the segment's
   * current visual state at the playhead. */
  function addVideoKeyframe() {
    if (!selectedSegment) return
    const len = segmentTimelineLength(selectedSegment)
    const pos = Math.max(0, playheadRef.current - selectedSegmentStart)
    const t = Math.min(1, Math.max(0, pos / Math.max(0.1, len)))
    const vs = segmentVisualState(selectedSegment, pos, len)
    const kf: VideoKeyframe = {
      t,
      x: vs.x,
      y: vs.y,
      scale: vs.scale,
      opacity: vs.opacity,
      rotate: vs.rotate,
    }
    const kfs = [...(selectedSegment.keyframes ?? [])]
    const existing = kfs.findIndex((k) => Math.abs(k.t - t) < 0.02)
    if (existing >= 0) kfs[existing] = kf
    else kfs.push(kf)
    kfs.sort((a, b) => a.t - b.t)
    patchSelectedSegment({ keyframes: kfs })
    setSelectedVideoKf(kfs.findIndex((k) => k === kf))
  }

  function deleteVideoKeyframe(index: number) {
    if (!selectedSegment) return
    patchSelectedSegment({
      keyframes: (selectedSegment.keyframes ?? []).filter((_, i) => i !== index),
    })
    setSelectedVideoKf(null)
  }

  function patchVideoKeyframe(index: number, patch: Partial<VideoKeyframe>) {
    if (!selectedSegment) return
    const kfs = [...(selectedSegment.keyframes ?? [])]
    if (!kfs[index]) return
    kfs[index] = { ...kfs[index], ...patch }
    kfs.sort((a, b) => a.t - b.t)
    patchSelectedSegment({ keyframes: kfs })
  }

  /** Round 4 — split screen (item 28). */
  function setSplitScreen(mode: 'none' | 'side' | 'top') {
    patchEdit((prev) => ({ ...prev, splitScreen: mode }))
  }

  /** Round 4 — sound effects library (item 5): Openverse audio search
   * with no category param — the query terms select sound effects.
   * (2026-12-04 fix: category=sound made Openverse return HTTP 400,
   * and category=sound_effect matches nothing.) */
  async function searchSfx() {
    const q = sfxQuery.trim()
    if (!q || sfxSearching) return
    setSfxSearching(true)
    setSfxError(null)
    const res = await searchMusicTracks(q, 1)
    if (res.ok) {
      setSfxResults(res.items.slice(0, 8))
      if (res.items.length === 0) setSfxError('No sound effects found — try a different word.')
    } else {
      setSfxResults([])
      setSfxError(res.error)
    }
    setSfxSearching(false)
  }

  async function addSfxTrack(item: MusicTrackItem) {
    if (addingSfxId) return
    setAddingSfxId(item.id)
    setSfxError(null)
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
      const safeName = item.title.replace(/[^\w\- ]+/g, '').trim() || 'sfx'
      const file = new File([blob], `${safeName}.${ext}`, { type: blob.type || 'audio/mpeg' })
      addMusicTrackFile(file, {
        kind: 'sfx',
        name: item.title,
        start: playheadRef.current,
        duration: item.duration_seconds ?? undefined,
        category: sfxCategory || undefined,
      })
    } catch {
      setSfxError(
        'Could not download this sound in the browser — try uploading the audio file instead.',
      )
    } finally {
      setAddingSfxId(null)
    }
  }

  /** Round 4 — audio track helpers (items 6, 22, 41–45, 47). */
  function patchMusicTrack(id: string, patch: Partial<MusicTrack>) {
    patchEdit((prev) => ({
      ...prev,
      music: prev.music.map((m) => (m.id === id ? { ...m, ...patch } : m)),
    }))
  }

  function toggleMusicMuted(track: MusicTrack) {
    patchMusicTrack(track.id, { muted: !(track.muted ?? false) })
  }

  /** Round 4 — solo is a model field (item 22): when any track is
   * solo, the export silences the rest; the preview mirrors it in
   * syncOverlayMedia. */
  function toggleMusicSolo(track: MusicTrack) {
    patchMusicTrack(track.id, { solo: !(track.solo ?? false) })
  }

  function toggleMusicLock(track: MusicTrack) {
    patchMusicTrack(track.id, { locked: !(track.locked ?? false) })
  }

  /** Round 4 — mute the whole video track (item 22): segment volumes
   * go to 0 and the old volumes are remembered for unmute, so the
   * export matches the preview. */
  function toggleVideoMuted(muted: boolean) {
    const e = editRef.current
    if (!e || muted === videoMuted) return
    if (muted) {
      for (const s of e.segments) prevSegVolumesRef.current.set(s.id, s.volume)
      patchEdit((prev) => ({
        ...prev,
        segments: prev.segments.map((s) => ({ ...s, volume: 0 })),
      }))
      setVideoMuted(true)
    } else {
      patchEdit((prev) => ({
        ...prev,
        segments: prev.segments.map((s) => ({
          ...s,
          volume: prevSegVolumesRef.current.get(s.id) ?? 1,
        })),
      }))
      prevSegVolumesRef.current.clear()
      setVideoMuted(false)
    }
  }

  function addVolumeKeyframe(track: MusicTrack) {
    const local = Math.max(0, playheadRef.current - track.start)
    const kfs = [...(track.volumeKeyframes ?? [])]
    const existing = kfs.findIndex((k) => Math.abs(k.t - local) < 0.1)
    if (existing >= 0) kfs[existing] = { t: local, volume: track.volume }
    else kfs.push({ t: local, volume: track.volume })
    kfs.sort((a, b) => a.t - b.t)
    patchMusicTrack(track.id, { volumeKeyframes: kfs })
  }

  function deleteVolumeKeyframe(track: MusicTrack, index: number) {
    patchMusicTrack(track.id, {
      volumeKeyframes: (track.volumeKeyframes ?? []).filter((_, i) => i !== index),
    })
  }

  /** Round 4 — measure a track's normalisation gain once (item 41)
   * and cache it; the preview gain update and the export both scale
   * by it (max boost 6 dB, from normalizeGainFactor). */
  async function ensureNormGain(track: MusicTrack) {
    if (normGainRef.current.has(track.id)) return
    const file =
      track.kind === 'detached'
        ? project
          ? getProjectFile(project.id)
          : undefined
        : musicFiles.get(track.id)
    if (!file) return
    setNormBusyId(track.id)
    try {
      const buffer = await decodeFileToAudioBuffer(file)
      normGainRef.current.set(track.id, normalizeGainFactor(buffer))
    } catch {
      // Undecodable here — the export measures again and reports it.
      normGainRef.current.set(track.id, 1)
    } finally {
      setNormBusyId(null)
    }
  }

  function toggleNormalize(track: MusicTrack) {
    const next = !(track.normalize ?? false)
    patchMusicTrack(track.id, { normalize: next })
    if (next) void ensureNormGain(track)
  }

  /** Round 4 — re-record a voiceover track (item 43): the next
   * recording replaces this track's file and length. */
  function reRecordVoiceover(track: MusicTrack) {
    reRecordTrackIdRef.current = track.id
    setSelection({ kind: 'music', id: track.id })
    void startVoiceover()
  }

  /** Round 4 — apply a caption style preset to every caption overlay
   * created by auto captions (item 37). */
  function applyCaptionPreset(preset: CaptionStylePreset) {
    setCaptionPreset(preset)
    const p = CAPTION_STYLE_PRESETS.find((c) => c.id === preset)
    if (!p) return
    if (captionIds.size === 0) {
      setCapNote('No captions yet — run Auto captions first, then pick a style.')
      return
    }
    patchEdit((prev) => ({
      ...prev,
      texts: prev.texts.map((t) =>
        captionIds.has(t.id)
          ? { ...t, style: p.style, font: p.font, color: p.color, size: p.size, bold: p.bold }
          : t,
      ),
    }))
    setCapNote(
      `Caption style “${p.label}” applied to ${captionIds.size} caption${captionIds.size === 1 ? '' : 's'}.`,
    )
  }

  /** Round 4 — translate captions with the same free MyMemory path
   * the clipper jobs use (item 40). No key, no new service. */
  async function translateText(text: string, targetLang: string): Promise<string> {
    const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=en|${targetLang}`
    const res = await fetch(url)
    if (!res.ok) throw new Error(`MyMemory returned HTTP ${res.status}`)
    const body = (await res.json()) as {
      responseData?: { translatedText?: string }
      responseStatus?: number
      responseDetails?: string
    }
    if (body.responseStatus !== 200 || !body.responseData?.translatedText) {
      throw new Error(body.responseDetails || 'MyMemory could not translate this text.')
    }
    return body.responseData.translatedText
  }

  async function translateCaptions() {
    const e = editRef.current
    if (!e || translateBusy) return
    if (captionIds.size === 0) {
      setTranslateNote('No captions yet — run Auto captions first, then translate them.')
      return
    }
    setTranslateBusy(true)
    setTranslateNote('Translating captions…')
    try {
      const targets = e.texts.filter((t) => captionIds.has(t.id))
      const translated = new Map<string, string>()
      for (const t of targets) {
        translated.set(t.id, await translateText(t.text, translateLang))
      }
      patchEdit((prev) => ({
        ...prev,
        texts: prev.texts.map((t) =>
          translated.has(t.id) ? { ...t, text: translated.get(t.id) as string } : t,
        ),
      }))
      const lang =
        TRANSLATE_LANGS.find((l) => l.code === translateLang)?.label ?? translateLang
      setTranslateNote(
        `Translated ${translated.size} caption${translated.size === 1 ? '' : 's'} to ${lang}.`,
      )
    } catch (err) {
      setTranslateNote(
        `Translation failed: ${err instanceof Error ? err.message : 'MyMemory could not be reached.'}`,
      )
    } finally {
      setTranslateBusy(false)
    }
  }

  /** Round 4 — crop box geometry (item 4): the preview canvas shows
   * the source cover-fit, so the crop fractions map through the
   * visible source rect. Returns the box as % of the preview box. */
  function cropBoxStyle(): React.CSSProperties | null {
    const v = hiddenVideoRef.current
    const canvas = previewCanvasRef.current
    const seg = selectedSegment
    if (!v || !canvas || !seg || v.videoWidth <= 0 || v.videoHeight <= 0) return null
    const crop = cropDraft ?? seg.crop ?? { x: 0, y: 0, w: 1, h: 1 }
    const sw = v.videoWidth
    const sh = v.videoHeight
    const cw = canvas.width
    const ch = canvas.height
    const s = Math.max(cw / sw, ch / sh)
    const vw = cw / s
    const vh = ch / s
    const ox = (sw - vw) / 2
    const oy = (sh - vh) / 2
    return {
      left: `${(((crop.x * sw - ox) * s) / cw) * 100}%`,
      top: `${(((crop.y * sh - oy) * s) / ch) * 100}%`,
      width: `${((crop.w * sw * s) / cw) * 100}%`,
      height: `${((crop.h * sh * s) / ch) * 100}%`,
    }
  }

  /** Round 4 — drag the crop box (move) or its bottom-right corner
   * (resize). The aspect locks to the output ratio whenever the ratio
   * is not Original. Commits to the segment on release. */
  function startCropDrag(kind: 'move' | 'corner', e: React.PointerEvent) {
    const seg = selectedSegment
    const box = previewBoxRef.current
    const canvas = previewCanvasRef.current
    const v = hiddenVideoRef.current
    if (!seg || !box || !canvas || !v || v.videoWidth <= 0) return
    e.preventDefault()
    e.stopPropagation()
    const rect = box.getBoundingClientRect()
    const startX = e.clientX
    const startY = e.clientY
    const orig = cropDraft ?? seg.crop ?? { x: 0, y: 0, w: 1, h: 1 }
    const locked = editRef.current?.ratio !== 'original'
    const sw = v.videoWidth
    const sh = v.videoHeight
    const cw = canvas.width
    const ch = canvas.height
    const s = Math.max(cw / sw, ch / sh)
    const ox = (sw - cw / s) / 2
    const oy = (sh - ch / s) / 2
    const dxFrac = (dxPx: number) => (dxPx / rect.width) * (cw / s) / sw
    const dyFrac = (dyPx: number) => (dyPx / rect.height) * (ch / s) / sh
    const pxToCropX = (clientX: number) =>
      (ox + ((clientX - rect.left) / rect.width) * (cw / s)) / sw
    const pxToCropY = (clientY: number) =>
      (oy + ((clientY - rect.top) / rect.height) * (ch / s)) / sh
    let moved = false
    let latest = orig
    const move = (ev: PointerEvent) => {
      if (Math.abs(ev.clientX - startX) > 2 || Math.abs(ev.clientY - startY) > 2) moved = true
      if (kind === 'move') {
        const nx = Math.min(Math.max(0, orig.x + dxFrac(ev.clientX - startX)), 1 - orig.w)
        const ny = Math.min(Math.max(0, orig.y + dyFrac(ev.clientY - startY)), 1 - orig.h)
        latest = { ...orig, x: nx, y: ny }
      } else {
        let nw = Math.min(Math.max(0.05, pxToCropX(ev.clientX) - orig.x), 1 - orig.x)
        let nh = Math.min(Math.max(0.05, pxToCropY(ev.clientY) - orig.y), 1 - orig.y)
        if (locked) {
          // Lock to the output ratio (cw/ch in display px).
          const wPx = nw * sw * s
          const hPx = nh * sh * s
          if (wPx > hPx * (cw / ch)) nh = wPx / (cw / ch) / (sh * s)
          else nw = (hPx * (cw / ch)) / (sw * s)
          nw = Math.min(nw, 1 - orig.x)
          nh = Math.min(nh, 1 - orig.y)
        }
        latest = { ...orig, w: nw, h: nh }
      }
      setCropDraft(latest)
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      if (moved) {
        patchSelectedSegment({ crop: latest })
        setCropDraft(null)
      }
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  /** Round 4 — download the current preview frame as a poster PNG (item 60). */
  function downloadPosterFrame() {
    const canvas = previewCanvasRef.current
    if (!canvas) return
    canvas.toBlob((blob) => {
      if (!blob) {
        setPosterNote('Could not capture this frame — try pausing first.')
        return
      }
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `poster-${formatDuration(playheadRef.current).replace(/:/g, '-')}.png`
      document.body.appendChild(a)
      a.click()
      a.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 5000)
      setPosterNote(`Poster frame downloaded (${formatDuration(playheadRef.current)}).`)
    }, 'image/png')
  }

  /** Round 4 — best-frame poster picker (item 67): sample 12 frames,
   * score sharpness with the engine's scorer, mark the ones with a
   * face, and offer the top 3 to download. */
  async function pickPosterFrames() {
    if (!project) return
    const sourceFile = getProjectFile(project.id)
    if (!sourceFile || posterBusy) return
    setPosterBusy(true)
    setPosterNote('Scanning frames for the sharpest one…')
    try {
      const dur = duration ?? 0
      if (dur <= 0) throw new Error('The video duration is not known yet.')
      const times = Array.from({ length: 12 }, (_, i) => ((i + 0.5) / 12) * dur)
      let faces = new Map<number, FaceBox | null>()
      try {
        faces = await detectFaceWindows(sourceFile, times)
      } catch {
        // No face marks; sharpness still ranks the frames.
      }
      const url = getProjectVideoUrl(project.id)
      if (!url) throw new Error('The source file is not in this browser session.')
      const video = document.createElement('video')
      video.muted = true
      video.preload = 'auto'
      video.src = url
      await new Promise<void>((resolve, reject) => {
        video.addEventListener('loadedmetadata', () => resolve(), { once: true })
        video.addEventListener('error', () => reject(new Error('Could not read the video.')), {
          once: true,
        })
      })
      const canvas = document.createElement('canvas')
      canvas.width = 160
      canvas.height = 90
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('Could not create a capture canvas.')
      const scored: PosterCandidate[] = []
      for (const t of times) {
        await new Promise<void>((resolve) => {
          const onSeeked = () => {
            video.removeEventListener('seeked', onSeeked)
            resolve()
          }
          video.addEventListener('seeked', onSeeked)
          video.currentTime = Math.min(t, Math.max(0, (video.duration || t) - 0.05))
        })
        if (video.readyState < 2 || video.videoWidth < 1) continue
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
        scored.push({
          time: t,
          score: scoreFrameSharpness(canvas),
          url: canvas.toDataURL('image/jpeg', 0.8),
          hasFace: (faces.get(t) ?? null) !== null,
        })
      }
      video.src = ''
      scored.sort((a, b) => (b.hasFace ? 1 : 0) - (a.hasFace ? 1 : 0) || b.score - a.score)
      const top = scored.slice(0, 3)
      if (top.length === 0) throw new Error('No frames could be read from this video.')
      setPosterCandidates(top)
      setPosterNote(
        top.some((c) => c.hasFace)
          ? 'Sharpest frames below — the ones with a face are listed first. Tap one to download it as the poster.'
          : 'Sharpest frames below — no face was found in the sampled frames, so these are ranked by sharpness only.',
      )
    } catch (err) {
      setPosterNote(
        `Poster picker failed: ${err instanceof Error ? err.message : 'could not read the video.'}`,
      )
    } finally {
      setPosterBusy(false)
    }
  }

  function downloadPosterCandidate(c: PosterCandidate) {
    const a = document.createElement('a')
    a.href = c.url
    a.download = `poster-${formatDuration(c.time).replace(/:/g, '-')}.jpg`
    document.body.appendChild(a)
    a.click()
    a.remove()
    setPosterNote(`Poster frame downloaded (${formatDuration(c.time)}).`)
  }

  /** Add any audio file as a timeline track (upload, library
   * download or voiceover recording all land here). */
  function addMusicTrackFile(
    file: File,
    opts?: {
      kind?: MusicKind
      name?: string
      start?: number
      duration?: number
      category?: string
    },
  ) {
    if (!edit) return
    if (isLocked('audio')) {
      setNotice('The audio track is locked — unlock it to add audio.')
      return
    }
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
      // Round 4 — new audio fields (items 6, 22, 41–44).
      ducking: false,
      volumeKeyframes: [],
      speed: 1,
      normalize: false,
      beats: [],
      category: opts?.category,
      muted: false,
      locked: false,
      solo: false,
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
        const replaceId = reRecordTrackIdRef.current
        reRecordTrackIdRef.current = null
        if (replaceId) {
          // Round 4 — re-record (item 43): swap this track's file +
          // length and keep its place on the timeline.
          const oldUrl = musicUrls.get(replaceId)
          if (oldUrl) URL.revokeObjectURL(oldUrl)
          const newUrl = URL.createObjectURL(file)
          setMusicFiles((prev) => new Map(prev).set(replaceId, file))
          setMusicUrls((prev) => new Map(prev).set(replaceId, newUrl))
          patchEdit((prev) => ({
            ...prev,
            music: prev.music.map((m) =>
              m.id === replaceId
                ? { ...m, duration: dur ?? m.duration, name: 'Voiceover' }
                : m,
            ),
          }))
          setSelection({ kind: 'music', id: replaceId })
          URL.revokeObjectURL(url)
          return
        }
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
    if (isLocked(track === 'pips2' ? 'pip2' : 'pip')) {
      setNotice(`The ${track === 'pips2' ? 'pip2' : 'pip'} track is locked — unlock it to add an overlay video.`)
      return
    }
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


  // ================= Round 5 helpers =================

  /** Round 5 — shared export inputs for the full export, GIF, batch
   * and queued exports (items 49–54). */
  function buildExportInputs(editOverride?: EditorEdit): EditorExportInputs | null {
    const sourceFile = project ? getProjectFile(project.id) : undefined
    const e = editOverride ?? editRef.current
    if (!project || !sourceFile || !e) return null
    const stabilization = new Map<string, { dx: number[]; dy: number[]; times: number[] }>()
    for (const [id, data] of stabDataRef.current) {
      if (data) stabilization.set(id, data)
    }
    return {
      sourceFile,
      edit: e,
      quality: exportQuality,
      resolution: exportRes,
      fps: exportFps,
      audioOnly: exportAudioOnly,
      withoutAudio: exportNoAudio,
      bgImageFile,
      bgImageFiles,
      camFiles,
      stabilization,
      musicFiles,
      pipFiles,
      pip2Files,
      onProgress: (elapsed, totalSeconds) =>
        setExportProgress(totalSeconds > 0 ? elapsed / totalSeconds : 0),
      isCancelled: () => exportCancelRef.current,
    }
  }

  function downloadBlob(blob: Blob, filename: string): void {
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    document.body.appendChild(a)
    a.click()
    a.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  /** Round 5 — Save now (item 29): draft + version snapshot at once. */
  function saveNow(): void {
    if (!project || !edit) return
    saveDraftEdit()
    const { savedAt } = autosaveProject(project.id, editRef.current ?? edit)
    setAutosaveAt(savedAt)
    setProjectVersions(listProjectVersions(project.id))
    setShareNote(`Saved now — version snapshot kept (${formatProjectTimestamp(savedAt)}).`)
  }

  // ---- Captions as whisper segments (items 7, 31–32) ----
  // Caption overlays keep their words relative to the overlay start;
  // these helpers convert to/from absolute-time caption segments.

  function captionOverlaysSorted(): TextOverlay[] {
    if (!edit) return []
    return edit.texts
      .filter((t) => captionIds.has(t.id))
      .sort((a, b) => a.start - b.start)
  }

  function captionSegmentsFromOverlays(): CaptionSegment[] {
    return captionOverlaysSorted().map((t) => ({
      start: t.start,
      end: t.start + t.duration,
      text: t.text,
      words: (t.words ?? []).map((w) => ({
        start: t.start + w.start,
        end: t.start + w.end,
        text: w.text,
      })),
    }))
  }

  function captionSegmentsAppliedToEdit(e: EditorEdit, segments: CaptionSegment[]): EditorEdit {
    const sorted = [...segments].sort((a, b) => a.start - b.start)
    const caps = e.texts
      .filter((t) => captionIds.has(t.id))
      .sort((a, b) => a.start - b.start)
    const nextTexts: TextOverlay[] = []
    for (const t of e.texts) {
      const idx = caps.findIndex((c) => c.id === t.id)
      if (idx < 0) {
        nextTexts.push(t)
        continue
      }
      const seg = sorted[idx]
      if (!seg) continue // whole caption deleted — drop the overlay
      nextTexts.push({
        ...t,
        text: seg.text,
        start: seg.start,
        duration: Math.max(0.1, seg.end - seg.start),
        words: (seg.words ?? []).map((w) => ({
          start: Math.max(0, w.start - seg.start),
          end: Math.max(0, w.end - seg.start),
          text: w.text,
        })),
      })
    }
    return { ...e, texts: nextTexts }
  }

  function applyCaptionSegments(segments: CaptionSegment[]): void {
    patchEdit((prev) => captionSegmentsAppliedToEdit(prev, segments))
  }

  function nudgeSelectedCaptionWord(delta: number): void {
    if (!capWordSel) return
    const caps = captionOverlaysSorted()
    const segIndex = caps.findIndex((t) => t.id === capWordSel.overlayId)
    if (segIndex < 0) return
    applyCaptionSegments(
      nudgeCaptionWord(captionSegmentsFromOverlays(), segIndex, capWordSel.wordIndex, delta),
    )
  }

  function splitSelectedCaptionWord(): void {
    if (!capWordSel) return
    const caps = captionOverlaysSorted()
    const segIndex = caps.findIndex((t) => t.id === capWordSel.overlayId)
    if (segIndex < 0) return
    const segs = captionSegmentsFromOverlays()
    const word = segs[segIndex]?.words?.[capWordSel.wordIndex]
    if (!word) return
    applyCaptionSegments(
      splitCaptionWord(segs, segIndex, capWordSel.wordIndex, (word.start + word.end) / 2),
    )
  }

  function mergeSelectedCaptionWord(): void {
    if (!capWordSel) return
    const caps = captionOverlaysSorted()
    const segIndex = caps.findIndex((t) => t.id === capWordSel.overlayId)
    if (segIndex < 0) return
    applyCaptionSegments(
      mergeCaptionWords(captionSegmentsFromOverlays(), segIndex, capWordSel.wordIndex),
    )
  }

  /** Shift caption segments earlier by the cuts before them, so the
   * captions stay in sync after video ranges are cut out. */
  function shiftSegmentsAfterCuts(
    segments: CaptionSegment[],
    ranges: { start: number; end: number }[],
  ): CaptionSegment[] {
    const sorted = [...ranges].sort((a, b) => a.start - b.start)
    return segments
      .map((seg) => {
        const shift = sorted.reduce(
          (acc, r) => acc + (seg.start >= r.end ? r.end - r.start : 0),
          0,
        )
        return {
          ...seg,
          start: seg.start - shift,
          end: seg.end - shift,
          words: (seg.words ?? []).map((w) => ({
            ...w,
            start: w.start - shift,
            end: w.end - shift,
          })),
        }
      })
      .filter((seg) => seg.end > seg.start)
  }

  /** Round 5 — cut the given transcript words out of the video
   * (item 31): video ranges cut via deleteTimeRange, caption words
   * removed, surviving captions shifted so they stay in sync. */
  function cutTranscriptWords(keys: Set<string>): void {
    const segs = captionSegmentsFromOverlays()
    if (segs.length === 0 || keys.size === 0) return
    const ranges = cutsFromTranscript(segs, keys)
    if (ranges.length === 0) return
    let out = editRef.current
    if (!out) return
    for (const r of [...ranges].sort((a, b) => b.start - a.start)) {
      out = deleteTimeRange(out, r.start, r.end)
    }
    const kept = shiftSegmentsAfterCuts(deleteWordsFromSegments(segs, keys), ranges)
    patchEdit(() => captionSegmentsAppliedToEdit(out, kept))
    setTranscriptSel(new Set())
  }

  /** Round 5 — filler-word removal (item 32): one tap cuts every
   * um/uh/er/like/… in the captions out of the video. */
  function removeFillerWords(): void {
    const segs = captionSegmentsFromOverlays()
    if (segs.length === 0) {
      setAutoEditNote('No captions yet — run Auto captions first, then filler removal can find um/uh.')
      return
    }
    const fillers = findFillerWords(segs)
    if (fillers.length === 0) {
      setAutoEditNote('No filler words (um / uh / er / like…) found in the captions.')
      return
    }
    const distinct = [...new Set(fillers.map((w) => w.text.toLowerCase()))].join(', ')
    cutTranscriptWords(new Set(fillers.map((w) => w.key)))
    setAutoEditNote(
      `Removed ${fillers.length} filler word${fillers.length === 1 ? '' : 's'} (${distinct}) — the video was cut at those times.`,
    )
  }

  /** Round 5 — one-tap Auto Edit (item 14): silences out, transitions
   * on the beats, captions re-added, centre reframe — each step only
   * runs when its input exists, and the note says which steps ran. */
  async function runAutoEdit(): Promise<void> {
    const sourceFile = project ? getProjectFile(project.id) : undefined
    const cur = editRef.current
    if (!sourceFile || !cur || autoEditBusy) return
    setAutoEditBusy(true)
    setAutoEditNote('Auto Edit: listening for silences…')
    try {
      const regions = await findSilences(sourceFile)
      const silenceRanges = regions.map((r) => ({ start: r.start, end: r.end }))
      const beats = cur.music.find((m) => (m.beats ?? []).length > 0)?.beats ?? []
      const caps = captionSegmentsFromOverlays()
      const shiftedCaps = shiftSegmentsAfterCuts(caps, silenceRanges)
      let reframeCrop: { x: number; y: number; w: number; h: number } | undefined
      const v = hiddenVideoRef.current
      if (cur.ratio !== 'original' && v && v.videoWidth > 0 && v.videoHeight > 0) {
        const size = outputSize(cur.ratio, 720, v.videoWidth, v.videoHeight)
        reframeCrop = centerReframeWindow(v.videoWidth, v.videoHeight, size.width / size.height)
      }
      const withoutCaps: EditorEdit = {
        ...cur,
        texts: cur.texts.filter((t) => !captionIds.has(t.id)),
      }
      const next = buildAutoEdit(withoutCaps, {
        silenceRanges,
        beats: beats.length > 0 ? beats : undefined,
        captions: shiftedCaps.length > 0 ? shiftedCaps : undefined,
        captionPreset,
        reframeCrop,
      })
      const added = next.texts.slice(withoutCaps.texts.length)
      patchEdit(() => next)
      setCaptionIds(new Set(added.map((o) => o.id)))
      const parts: string[] = []
      parts.push(
        silenceRanges.length > 0
          ? `cut ${silenceRanges.length} silence${silenceRanges.length === 1 ? '' : 's'}`
          : 'no silences found',
      )
      parts.push(
        beats.length > 0
          ? `placed transitions on ${beats.length} beats`
          : 'no beats yet — run beat detection on a music track first',
      )
      parts.push(
        shiftedCaps.length > 0
          ? `re-added ${shiftedCaps.length} caption${shiftedCaps.length === 1 ? '' : 's'}`
          : 'no captions yet — run Auto captions first',
      )
      parts.push(reframeCrop ? 'reframed every piece (centre)' : 'reframe skipped (Original ratio)')
      setAutoEditNote(`Auto Edit done — ${parts.join('; ')}.`)
    } catch (err) {
      setAutoEditNote(
        `Auto Edit failed: ${err instanceof Error ? err.message : 'could not read the audio.'}`,
      )
    } finally {
      setAutoEditBusy(false)
    }
  }

  /** Round 5 — clip info (item 46): real probe; fps is shown only
   * when measured, otherwise "unknown". */
  async function probeClip(): Promise<void> {
    const sourceFile = project ? getProjectFile(project.id) : undefined
    if (!sourceFile || probeBusy) return
    setProbeBusy(true)
    setProbeNote(null)
    try {
      const res = await probeVideo(sourceFile)
      setClipProbe(res)
      if (res.fps == null) {
        setProbeNote('Frame rate could not be measured from this file — shown as unknown, never guessed.')
      }
    } finally {
      setProbeBusy(false)
    }
  }

  // ---- Background-replacement image (item 8) ----

  function loadSegBgImage(file: File, id: string): void {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      segBgImageElsRef.current.set(id, img)
      drawPreview()
    }
    img.onerror = () => {
      segBgImageElsRef.current.delete(id)
    }
    img.src = url
  }

  function pickSegBgImage(segId: string): void {
    bgSegTargetRef.current = segId
    bgSegInputRef.current?.click()
  }

  function handleSegBgFile(file: File | undefined): void {
    const segId = bgSegTargetRef.current
    if (!file || !segId) return
    const id = `bgimg-${newId()}`
    setBgImageFiles((prev) => new Map(prev).set(id, file))
    loadSegBgImage(file, id)
    if (selectedSegment && selectedSegment.id === segId) {
      patchSelectedSegment({ bgImageId: id })
    }
  }

  function clearSegBgImage(): void {
    if (!selectedSegment?.bgImageId) return
    const id = selectedSegment.bgImageId
    setBgImageFiles((prev) => {
      const next = new Map(prev)
      next.delete(id)
      return next
    })
    segBgImageElsRef.current.delete(id)
    patchSelectedSegment({ bgImageId: null })
  }

  // ---- Multi-cam (item 12) ----

  function handleCamBFile(file: File | undefined): void {
    if (!file || !edit) return
    const id = `cam-b-${newId()}`
    setCamFiles((prev) => new Map(prev).set(id, file))
    const url = URL.createObjectURL(file)
    setCamUrls((prev) => new Map(prev).set(id, url))
    patchEdit((prev) => ({
      ...prev,
      camAngles: { ...(prev.camAngles ?? { switches: [] }), bFileId: id },
    }))
  }

  function switchAngle(angle: 'a' | 'b'): void {
    if (!edit) return
    if (angle === 'b' && !edit.camAngles?.bFileId) {
      setNotice('Add an angle B file first — angle A is the main source video.')
      return
    }
    patchEdit((prev) => switchCamAngle(prev, playheadRef.current, angle))
    drawPreview()
  }

  // ---- Nested sequences (item 11) ----

  function makeNested(): void {
    const e = editRef.current
    if (!e) return
    const ids =
      multiIdsRef.current.length > 0
        ? multiIdsRef.current
        : selectionRef.current?.kind === 'segment'
          ? [selectionRef.current.id]
          : []
    if (ids.length === 0) {
      setNotice('Select one or more pieces to make a nested sequence.')
      return
    }
    const picked = e.segments.filter((s) => ids.includes(s.id))
    if (picked.length === 0) return
    if (picked.some((s) => s.nested)) {
      setNotice('A nested piece cannot be nested again — the editor supports one level.')
      return
    }
    const nestedTotal = picked.reduce((sum, s) => sum + segmentTimelineLength(s), 0)
    const nestedEdit: EditorEdit = {
      ...blankEdit(Math.max(0.5, nestedTotal)),
      segments: picked.map((s) => ({ ...s, nested: null })),
      texts: [],
      music: [],
    }
    const first = picked[0]
    const wrapper: VideoSegment = {
      ...first,
      id: newId(),
      sourceEnd: picked[picked.length - 1].sourceEnd,
      speed: 1,
      speedCurve: 'constant',
      velocityCurve: null,
      filter: 'none',
      effect: 'none',
      transition: first.transition,
      nested: nestedEdit,
    }
    patchEdit((prev) => {
      const kept = prev.segments.filter((s) => !ids.includes(s.id))
      const at = prev.segments.findIndex((s) => s.id === ids[0])
      const insertAt = at >= 0 ? at : kept.length
      return {
        ...prev,
        segments: [...kept.slice(0, insertAt), wrapper, ...kept.slice(insertAt)],
      }
    })
    setSelection({ kind: 'segment', id: wrapper.id })
    setMultiIds([])
    setNotice(
      'Nested sequence created — use “Edit nested” to edit it in place. The export flattens it; the preview shows the plain footage for a nested piece.',
    )
  }

  /** Un-nest one piece: its inner pieces come back to the main timeline. */
  function unnestSegment(segId: string): void {
    const e = editRef.current
    if (!e) return
    const seg = e.segments.find((s) => s.id === segId)
    if (!seg?.nested) return
    const flat = flattenEdit({ ...e, segments: [seg] })
    patchEdit((prev) => {
      const idx = prev.segments.findIndex((s) => s.id === segId)
      if (idx < 0) return prev
      const segStart = segmentTimelineStart(prev, idx)
      const inner = flat.edit.segments
      const nestedTexts = flat.edit.texts
        .slice(prev.texts.length)
        .map((t) => ({ ...t, start: t.start + segStart }))
      const nestedMusic = flat.edit.music
        .slice(prev.music.length)
        .map((m) => ({ ...m, start: m.start + segStart }))
      return {
        ...prev,
        segments: [...prev.segments.slice(0, idx), ...inner, ...prev.segments.slice(idx + 1)],
        texts: [...prev.texts, ...nestedTexts],
        music: [...prev.music, ...nestedMusic],
      }
    })
    setNestedViewId(null)
  }

  function deleteNestedPiece(innerId: string): void {
    if (!nestedViewId) return
    patchEdit((prev) => ({
      ...prev,
      segments: prev.segments.map((s) =>
        s.id === nestedViewId && s.nested
          ? {
              ...s,
              nested: { ...s.nested, segments: s.nested.segments.filter((inner) => inner.id !== innerId) },
            }
          : s,
      ),
    }))
  }

  // ---- Motion tracking (item 1) ----
  // Text, sticker and PIP overlays carry position keyframes. For text /
  // stickers the keyframed x/y is the overlay centre (same as the base
  // x/y); for PIP the keyframed x/y is the centre of the frame (the
  // tracked point), while the base x/y stays the top-left corner —
  // see pipVisualState in lib/editor-model.ts.

  async function startTrackingAt(x: number, y: number): Promise<void> {
    const sourceFile = project ? getProjectFile(project.id) : undefined
    const cur = editRef.current
    if (!sourceFile || !cur || trackingBusy) return
    const sel = selectionRef.current
    if (!sel || (sel.kind !== 'text' && sel.kind !== 'sticker' && sel.kind !== 'pip' && sel.kind !== 'pip2')) {
      setTrackingNote('Select a text, sticker or picture-in-picture overlay first, then pick the point to track.')
      return
    }
    const active = segmentAt(cur, Math.min(playheadRef.current, Math.max(0, editDuration(cur) - 0.001)))
    const seg = selectedSegment ?? active?.segment
    if (!seg) return
    const segIndex = cur.segments.findIndex((s) => s.id === seg.id)
    const segStart = segIndex >= 0 ? segmentTimelineStart(cur, segIndex) : 0
    setTrackingBusy(true)
    setTrackingNote('Tracking the point through this piece…')
    try {
      const result = await trackPointInVideo(sourceFile, seg, x, y)
      const overlay =
        sel.kind === 'text'
          ? cur.texts.find((t) => t.id === sel.id)
          : sel.kind === 'sticker'
            ? cur.stickers.find((s) => s.id === sel.id)
            : sel.kind === 'pip'
              ? cur.pips.find((p) => p.id === sel.id)
              : cur.pips2.find((p) => p.id === sel.id)
      if (!overlay) {
        setTrackingNote('That overlay is gone — select it again and retry.')
        return
      }
      const overlayStartInSeg = Math.max(0, overlay.start - segStart)
      const keyframes = trackingToOverlayKeyframes(result.keyframes, overlay.duration, overlayStartInSeg)
      if (sel.kind === 'text') {
        patchEdit((prev) => ({
          ...prev,
          texts: prev.texts.map((t) => (t.id === sel.id ? { ...t, keyframes } : t)),
        }))
      } else if (sel.kind === 'sticker') {
        patchEdit((prev) => ({
          ...prev,
          stickers: prev.stickers.map((s) => (s.id === sel.id ? { ...s, keyframes } : s)),
        }))
      } else {
        // PIP (either overlay track): the keyframed x/y is the centre
        // of the frame — pipVisualState centres the PIP on it.
        patchEdit((prev) => ({
          ...prev,
          pips: prev.pips.map((p) => (p.id === sel.id ? { ...p, keyframes } : p)),
          pips2: prev.pips2.map((p) => (p.id === sel.id ? { ...p, keyframes } : p)),
        }))
      }
      setTrackingNote(
        `${result.trackingNote} (${result.quality}, ${result.keyframes.length} keyframes.)`,
      )
    } catch (err) {
      setTrackingNote(
        `Motion tracking failed: ${err instanceof Error ? err.message : 'could not read the video.'}`,
      )
    } finally {
      setTrackingBusy(false)
      setTrackPickMode(false)
    }
  }

  /** Preview click while a pick mode is on: motion-track point or mask point. */
  function handlePreviewClick(e: React.MouseEvent<HTMLDivElement>): void {
    const el = previewBoxRef.current
    if (!el) return
    if ((e.target as HTMLElement).closest('button')) return
    const rect = el.getBoundingClientRect()
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
    const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height))
    if (trackPickMode) {
      void startTrackingAt(x, y)
      return
    }
    if (maskPickMode) {
      addMaskPoint(x, y)
    }
  }

  // ---- Velocity curves (item 2) ----
  // Editor y is 0..1 top-to-bottom; speed maps log 0.1..10 so slow
  // speeds stay adjustable.

  function velocityEditorPoints(): { x: number; y: number }[] {
    const curve = normaliseVelocityCurve(selectedSegment?.velocityCurve) ?? DEFAULT_VELOCITY_CURVE
    return curve.points.map((p) => ({
      x: p.t,
      y: 1 - Math.log(p.speed / 0.1) / Math.log(100),
    }))
  }

  function setVelocityPoints(points: { x: number; y: number }[]): void {
    if (!selectedSegment) return
    const curve: BezierVelocityCurve = {
      points: points.map((p) => ({
        t: Math.max(0, Math.min(1, p.x)),
        speed: Math.max(0.1, Math.min(10, 0.1 * Math.pow(100, 1 - p.y))),
      })),
    }
    patchSelectedSegment({ velocityCurve: normaliseVelocityCurve(curve) })
  }

  function addVelocityPoint(): void {
    if (!selectedSegment) return
    const pts = velocityEditorPoints()
    const midX = pts.length > 0 ? pts[Math.floor(pts.length / 2)].x : 0.5
    setVelocityPoints([...pts, { x: Math.min(0.95, Math.max(0.05, midX + 0.05)), y: 0.5 }])
  }

  // ---- Advanced masks (item 3) ----

  function maskForTarget(): AdvancedMask | null {
    if (maskTarget === 'segment') return selectedSegment?.advancedMask ?? null
    if (maskTarget === 'text') return selectedText?.advancedMask ?? null
    if (maskTarget === 'sticker') return selectedSticker?.advancedMask ?? null
    return selectedPipAny?.advancedMask ?? null
  }

  function patchMask(next: AdvancedMask | null): void {
    const value = next ? normaliseAdvancedMask(next) : null
    if (maskTarget === 'segment') patchSelectedSegment({ advancedMask: value })
    else if (maskTarget === 'text') patchSelectedText({ advancedMask: value })
    else if (maskTarget === 'sticker') patchSelectedSticker({ advancedMask: value })
    else patchSelectedPip({ advancedMask: value })
  }

  function addMaskPoint(x: number, y: number): void {
    const cur = maskForTarget() ?? DEFAULT_ADVANCED_MASK
    const points = [
      ...(cur.points ?? []),
      { x: Math.round(x * 1000) / 1000, y: Math.round(y * 1000) / 1000 },
    ]
    patchMask({ ...cur, points })
  }

  function addMaskKeyframe(): void {
    const cur = maskForTarget()
    if (!cur || cur.points.length < 3) {
      setNotice('Add at least 3 mask points first — a polygon needs 3 corners.')
      return
    }
    const start =
      maskTarget === 'segment'
        ? selectedSegmentStart
        : maskTarget === 'text'
          ? (selectedText?.start ?? 0)
          : maskTarget === 'sticker'
            ? (selectedSticker?.start ?? 0)
            : (selectedPipAny?.start ?? 0)
    const dur =
      maskTarget === 'segment'
        ? selectedSegmentLength
        : maskTarget === 'text'
          ? (selectedText?.duration ?? 1)
          : maskTarget === 'sticker'
            ? (selectedSticker?.duration ?? 1)
            : (selectedPipAny?.duration ?? 1)
    const t = Math.max(0, Math.min(1, (playheadRef.current - start) / Math.max(0.1, dur)))
    const keyframes = [
      ...(cur.keyframes ?? []).filter((k) => Math.abs(k.t - t) > 0.01),
      { t: Math.round(t * 1000) / 1000, points: cur.points },
    ]
    patchMask({ ...cur, keyframes })
  }

  // ---- LUTs / curves / HSL (items 5, 17–19) ----

  function applyLut(lutId: string | null): void {
    patchEdit((prev) => ({ ...prev, grade: { ...(prev.grade ?? {}), lutId } }))
  }

  async function importCubeFile(file: File | undefined): Promise<void> {
    if (!file) return
    try {
      const text = await file.text()
      const parsed = parseCube(text)
      const lut: CustomLut = {
        id: `custom-${newId()}`,
        name: file.name.replace(/\.cube$/i, ''),
        cubeText: text,
      }
      patchEdit((prev) => ({
        ...prev,
        customLuts: [...(prev.customLuts ?? []), lut],
        grade: { ...(prev.grade ?? {}), lutId: lut.id },
      }))
      setLutFileNote(`Imported “${lut.name}” (.cube, ${parsed.size}³) and applied it.`)
    } catch (err) {
      setLutFileNote(
        `Could not import that .cube file: ${err instanceof Error ? err.message : 'not a valid .cube file.'}`,
      )
    }
  }

  function setCurveChannelPoints(points: { x: number; y: number }[]): void {
    const clean = normaliseCurvePoints(points)
    patchEdit((prev) => ({
      ...prev,
      grade: {
        ...(prev.grade ?? {}),
        curves: {
          ...(prev.grade?.curves ?? DEFAULT_RGB_CURVES),
          [curveChannel]: clean,
        },
      },
    }))
  }

  function setHslBandValue(band: HslBandId, field: 'hue' | 'saturation' | 'lightness', value: number): void {
    patchEdit((prev) => {
      const hsl: HslAdjust = {
        ...(prev.grade?.hsl ?? DEFAULT_HSL_ADJUST),
        [band]: { ...(prev.grade?.hsl?.[band] ?? { hue: 0, saturation: 0, lightness: 0 }), [field]: value },
      }
      return { ...prev, grade: { ...(prev.grade ?? {}), hsl } }
    })
  }

  // ---- Mastering + peak meters (items 6, 40) ----

  async function measureMastering(): Promise<void> {
    const sourceFile = project ? getProjectFile(project.id) : undefined
    if (!sourceFile || masteringBusy) return
    setMasteringBusy(true)
    setMasteringNote('Measuring loudness…')
    try {
      const main = await measureFileLoudness(sourceFile)
      setMasteringMeasured(main)
      const measurements: { lufsApprox: number; durationSeconds: number }[] = [
        { lufsApprox: main.lufsApprox, durationSeconds: main.durationSeconds },
      ]
      for (const track of editRef.current?.music ?? []) {
        const file = musicFiles.get(track.id)
        if (!file) continue
        try {
          const m = await measureFileLoudness(file)
          measurements.push({ lufsApprox: m.lufsApprox, durationSeconds: m.durationSeconds })
        } catch {
          // One undecodable track never blocks the mix estimate.
        }
      }
      setMixLufs(estimateMixLoudness(measurements))
      const target = editRef.current?.mastering?.targetLufs ?? -14
      const gain = masteringGainDb(estimateMixLoudness(measurements), target)
      setMasteringNote(
        `Mix is about ${Number.isFinite(estimateMixLoudness(measurements)) ? `${estimateMixLoudness(measurements).toFixed(1)} LUFS` : 'unmeasurable'} — mastering to ${target} LUFS would apply ${gain >= 0 ? '+' : ''}${gain.toFixed(1)} dB (clamped ±12 dB) plus a −1 dB limiter.`,
      )
    } catch (err) {
      setMasteringNote(
        `Loudness could not be measured: ${err instanceof Error ? err.message : 'the audio could not be decoded.'} Mastering still applies its limiter, with 0 dB gain.`,
      )
    } finally {
      setMasteringBusy(false)
    }
  }

  /** Per-track peak meter (item 40). Reuses the noise-reduction
   * graph's source node when one exists (a media element can only
   * have one MediaElementSource); otherwise builds the same graph
   * shape and stores it there, so noise reduction still works. */
  function ensureMeter(trackId: string, el: HTMLAudioElement): void {
    if (metersRef.current.has(trackId)) return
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
      metersRef.current.set(trackId, createPeakMeter(g.ctx, g.source))
      if (g.ctx.state === 'suspended') void g.ctx.resume().catch(() => undefined)
    } catch {
      setMetersNote('A peak meter could not be attached to one track — its volume fader still works.')
    }
  }

  function enableMeters(): void {
    const e = editRef.current
    if (!e) return
    let attached = 0
    for (const track of e.music) {
      const el = musicAudioRefs.current.get(track.id)
      if (!el) continue
      ensureMeter(track.id, el)
      if (metersRef.current.has(track.id)) attached += 1
    }
    setMetersOn(true)
    setMetersNote(
      attached > 0
        ? `Live meters on for ${attached} track${attached === 1 ? '' : 's'} — they read while the audio plays.`
        : 'No audio elements are loaded yet — add a music track first.',
    )
  }

  // Round 5 — read the live meters a few times a second while on.
  useEffect(() => {
    if (!metersOn) return
    const id = window.setInterval(() => {
      const next = new Map<string, number>()
      for (const [trackId, meter] of metersRef.current) {
        try {
          next.set(trackId, meter.read())
        } catch {
          // A dead meter reads nothing — skip it.
        }
      }
      setMeterLevels(next)
    }, 150)
    return () => window.clearInterval(id)
  }, [metersOn])

  /** Waveform analyser for the Colour scopes (item 20): taps the
   * hidden preview video once; the source stays connected to the
   * speakers so the video keeps its sound. */
  function ensureVideoAnalyser(): void {
    if (videoAnalyserRef.current) return
    const v = hiddenVideoRef.current
    if (!v) return
    try {
      const Ctx =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (!Ctx) throw new Error('No AudioContext')
      const ctx = videoAudioCtxRef.current ?? new Ctx()
      videoAudioCtxRef.current = ctx
      const source = ctx.createMediaElementSource(v)
      const analyser = ctx.createAnalyser()
      analyser.fftSize = 512
      analyser.smoothingTimeConstant = 0.3
      source.connect(analyser)
      source.connect(ctx.destination)
      videoAnalyserRef.current = analyser
      if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined)
    } catch {
      setScopesNote('The live waveform could not be attached to the preview video — the histogram still works.')
    }
  }

  // ---- Presets store (items 13, 59) ----

  function refreshPresets(): void {
    setEffectPresets(loadEffectPresets())
    setRampPresets(loadSpeedRampPresets())
  }

  function saveCurrentAsEffectPreset(): void {
    if (!selectedSegment) {
      setNotice('Select a piece first — the preset saves its transition, filter and text style.')
      return
    }
    const name = presetName.trim()
    if (!name) {
      setNotice('Name the preset first.')
      return
    }
    const textStyle = edit?.texts.find((t) => t.start <= playheadRef.current && playheadRef.current < t.start + t.duration)
    saveEffectPreset({
      name,
      transition: selectedSegment.transition,
      filter: selectedSegment.filter,
      effect: selectedSegment.effect,
      textStyle: textStyle?.style ?? 'plain',
    })
    setPresetName('')
    refreshPresets()
    setNotice(`Preset “${name}” saved.`)
  }

  function applyEffectPreset(id: string): void {
    const preset = effectPresets.find((p) => p.id === id)
    if (!preset) return
    patchEdit((prev) => applyEffectPresetToEdit(prev, preset))
    setNotice(`Preset “${preset.name}” applied to every piece.`)
  }

  function deleteEffectPresetById(id: string): void {
    deleteEffectPreset(id)
    refreshPresets()
  }

  function saveCurrentRampPreset(): void {
    if (!selectedSegment) {
      setNotice('Select a piece with a velocity curve first.')
      return
    }
    const name = rampName.trim()
    if (!name) {
      setNotice('Name the speed-ramp preset first.')
      return
    }
    const curve = normaliseVelocityCurve(selectedSegment.velocityCurve)
    if (!curve) {
      setNotice('This piece has no custom velocity curve yet — drag the curve points first.')
      return
    }
    saveSpeedRampPreset(name, curve)
    setRampName('')
    refreshPresets()
    setNotice(`Speed-ramp preset “${name}” saved.`)
  }

  function applyRampPreset(id: string): void {
    const preset = rampPresets.find((p) => p.id === id)
    if (!preset || !selectedSegment) return
    patchSelectedSegment({ velocityCurve: normaliseVelocityCurve(preset.curve) })
    setNotice(`Speed-ramp preset “${preset.name}” applied to this piece.`)
  }

  function deleteRampPresetById(id: string): void {
    deleteSpeedRampPreset(id)
    refreshPresets()
  }

  // ---- Project file / sharing / versions / starters (items 26–30) ----

  function downloadProject(): void {
    if (!edit || !project) return
    downloadProjectFile(edit, {
      name: project.title,
      sourceFileName: project.fileName,
      sourceDurationSeconds: project.durationSeconds ?? undefined,
    })
    setShareNote('Project file downloaded — the recipient imports it and re-selects the source video.')
  }

  async function importProjectFile(file: File | undefined): Promise<void> {
    if (!file || !project) return
    try {
      const text = await file.text()
      const parsed = parseProjectFile(text)
      patchEdit(() => parsed.edit)
      setSelection(null)
      setMultiIds([])
      setShareNote(
        'Project file imported — re-select the source video if the preview is blank (project files never carry the video itself).',
      )
    } catch (err) {
      setShareNote(
        `Could not import that project file: ${err instanceof Error ? err.message : 'not a valid project file.'}`,
      )
    }
  }

  async function shareProject(): Promise<void> {
    if (!edit || !project) return
    const text = projectSummaryText(edit, {
      name: project.title,
      savedAt: new Date().toISOString(),
      appVersion: 'studio-editor',
    })
    try {
      await navigator.clipboard.writeText(text)
      setShareNote('Project summary copied — send it with the downloaded .json project file. There is no server: the recipient imports the file.')
    } catch {
      setShareNote('Could not copy to the clipboard — download the project file and share it directly instead.')
    }
  }

  function restoreVersion(versionId: string): void {
    if (!projectId) return
    const restored = restoreProjectVersion(projectId, versionId)
    if (!restored) {
      setShareNote('That version could not be restored — it may have been cleared.')
      return
    }
    patchEdit(() => restored)
    setSelection(null)
    setMultiIds([])
    setShareNote(`Restored the version from ${formatProjectTimestamp(projectVersions.find((v) => v.id === versionId)?.savedAt ?? null)}.`)
  }

  function newFromStarter(starterId: string): void {
    const dur = duration ?? total
    if (!dur || dur <= 0) return
    patchEdit(() => createProjectFromStarter(starterId, dur))
    setSelection(null)
    setMultiIds([])
    const starter = PROJECT_STARTERS.find((s) => s.id === starterId)
    setShareNote(`Started fresh from the “${starter?.label ?? starterId}” starter — the video stays, the edit is new.`)
  }

  // ---- Export, advanced (items 49–54) ----

  async function snapshotPng(): Promise<void> {
    const canvas = previewCanvasRef.current
    if (!canvas) return
    const ok = await downloadCanvasSnapshot(canvas, 'preview-snapshot.png')
    setSnapshotNote(
      ok
        ? 'Snapshot saved — this is the video frame only; text, stickers and PIP are HTML overlays in the preview, not pixels in the PNG.'
        : 'The preview frame could not be read as a PNG.',
    )
  }

  async function exportGif(): Promise<void> {
    const inputs = buildExportInputs()
    if (!inputs || gifBusy) return
    const idx = selectedSegmentIndex >= 0 ? selectedSegmentIndex : 0
    const limits = gifEncodeLimits()
    setGifBusy(true)
    setGifNote('Rendering GIF…')
    try {
      const result = await exportSegmentAsGif(inputs, idx, { fps: 10, maxWidth: limits.maxWidth, maxSeconds: limits.maxSeconds })
      if (result.ok) {
        downloadBlob(result.blob, `clip-piece-${idx + 1}.gif`)
        setGifNote(`GIF saved — honest limits: ${limits.maxFps} fps, ${limits.maxWidth} px wide, up to ${limits.maxSeconds}s per piece.`)
      } else {
        setGifNote(`GIF export failed: ${result.error}`)
      }
    } finally {
      setGifBusy(false)
    }
  }

  async function batchExport(): Promise<void> {
    const inputs = buildExportInputs()
    if (!inputs || batchBusy) return
    setBatchBusy(true)
    setBatchNote('Batch export running — each piece downloads as it finishes…')
    try {
      const results = await batchExportPieces(inputs, (i, totalCount) =>
        setBatchNote(`Batch export: piece ${i + 1} of ${totalCount}…`),
      )
      let okCount = 0
      results.forEach((r, i) => {
        if (r.ok && r.blob) {
          okCount += 1
          downloadBlob(r.blob, `clip-piece-${i + 1}.${(r.mimeType ?? '').includes('mp4') ? 'mp4' : 'webm'}`)
        }
      })
      setBatchNote(
        okCount === results.length
          ? `Batch export done — ${okCount} piece${okCount === 1 ? '' : 's'} downloaded.`
          : `Batch export finished with ${results.length - okCount} failed piece${results.length - okCount === 1 ? '' : 's'} — ${okCount} downloaded.`,
      )
    } finally {
      setBatchBusy(false)
    }
  }

  function downloadCaptions(kind: 'srt' | 'vtt'): void {
    const segs = captionSegmentsFromOverlays()
    if (segs.length === 0) {
      setGifNote('No captions yet — run Auto captions first, then download the subtitles.')
      return
    }
    const text = kind === 'srt' ? captionsToSrt(segs) : captionsToVtt(segs)
    downloadTextFile(`captions.${kind}`, text, kind === 'srt' ? 'text/plain' : 'text/vtt')
  }

  function downloadMarkers(): void {
    if (!edit) return
    downloadTextFile('markers.txt', markersExportText(edit), 'text/plain')
  }

  function enqueueFullExport(): void {
    const inputs = buildExportInputs()
    if (!inputs) return
    const name = `Full export (${exportRes}p ${exportFps}fps)`
    setRenderQueue((prev) =>
      enqueueRenderJob(prev, {
        name,
        run: async () => {
          const result = await renderEditorExport({ ...inputs, isCancelled: () => exportCancelRef.current })
          if (!result.ok) throw new Error(result.cancelled ? 'Cancelled.' : result.error)
          downloadBlob(result.blob, `magician-clipper-edit.${result.container === 'mp4' ? 'mp4' : 'webm'}`)
          return { name, seconds: result.seconds }
        },
      }),
    )
  }

  function enqueuePieceExport(index: number): void {
    const inputs = buildExportInputs()
    if (!inputs || !edit) return
    const seg = edit.segments[index]
    if (!seg) return
    const name = `Piece ${index + 1} (${formatDuration(segmentTimelineLength(seg))})`
    setRenderQueue((prev) =>
      enqueueRenderJob(prev, {
        name,
        run: async () => {
          const pieceEdit: EditorEdit = { ...inputs.edit, segments: [inputs.edit.segments[index]] }
          const result = await renderEditorExport({ ...inputs, edit: pieceEdit, isCancelled: () => exportCancelRef.current })
          if (!result.ok) throw new Error(result.cancelled ? 'Cancelled.' : result.error)
          downloadBlob(result.blob, `clip-piece-${index + 1}.${result.container === 'mp4' ? 'mp4' : 'webm'}`)
          return { name, seconds: result.seconds }
        },
      }),
    )
  }

  async function runQueue(): Promise<void> {
    if (queueRunning) return
    setQueueRunning(true)
    try {
      const finalQueue = await runRenderQueue(renderQueue, (q) => setRenderQueue(q))
      setRenderQueue(finalQueue)
    } finally {
      setQueueRunning(false)
    }
  }

  // ---- Import from link (item 58) + silence highlights (item 39) ----

  async function importFromLink(): Promise<void> {
    if (!project || linkBusy) return
    const url = linkUrl.trim()
    if (!url) {
      setLinkNote('Paste a direct MP4 link first.')
      return
    }
    setLinkBusy(true)
    setLinkNote('Fetching the link…')
    try {
      const file = await importVideoFromLink(url)
      setProjectFile(project.id, file)
      setFileTick((t) => t + 1)
      setLinkNote(`Imported “${file.name}” as this project's source video.`)
    } catch (err) {
      setLinkNote(err instanceof Error ? err.message : 'That link could not be imported.')
    } finally {
      setLinkBusy(false)
    }
  }

  async function loadSilenceHighlights(): Promise<void> {
    const sourceFile = project ? getProjectFile(project.id) : undefined
    if (!sourceFile || silenceHlBusy) return
    setSilenceHlBusy(true)
    try {
      const highlights = await silenceHighlights(sourceFile)
      setSilenceHl(highlights)
    } catch {
      setSilenceHl(null)
    } finally {
      setSilenceHlBusy(false)
    }
  }

  // ---- Per-face reframe (item 10) + speaker zoom (item 60) ----

  async function runFacePan(): Promise<void> {
    const sourceFile = project ? getProjectFile(project.id) : undefined
    const seg = selectedSegment
    const cur = editRef.current
    if (!sourceFile || !seg || facePanBusy || !cur) return
    const v = hiddenVideoRef.current
    if (!v || v.videoWidth <= 0 || v.videoHeight <= 0) {
      setFacePanNote('The source video size is not known yet — wait for the preview to load, then retry.')
      return
    }
    if (cur.ratio === 'original') {
      setFacePanNote('Per-face reframe needs a target ratio — pick 9:16, 1:1 or another ratio first.')
      return
    }
    setFacePanBusy(true)
    setFacePanNote('Detecting faces across this piece…')
    try {
      const size = outputSize(cur.ratio, 720, v.videoWidth, v.videoHeight)
      const result = await computeFacePanKeyframes(sourceFile, seg, size.width / size.height)
      const crop = centerReframeWindow(v.videoWidth, v.videoHeight, size.width / size.height)
      patchSelectedSegment({ crop, keyframes: result.keyframes })
      setFacePanNote(result.note)
    } catch (err) {
      setFacePanNote(
        `Face-tracked reframe failed: ${err instanceof Error ? err.message : 'face detection could not run here.'}`,
      )
    } finally {
      setFacePanBusy(false)
    }
  }

  async function runSpeakerZoom(): Promise<void> {
    const sourceFile = project ? getProjectFile(project.id) : undefined
    const seg = selectedSegment
    if (!sourceFile || !seg || speakerZoomBusy) return
    setSpeakerZoomBusy(true)
    setSpeakerZoomNote('Measuring loud moments…')
    try {
      const result = await computeSpeakerZoomKeyframes(sourceFile, seg)
      if (result.keyframes.length === 0) {
        setSpeakerZoomNote(`${result.note} (Energy-based punch-in on loud moments — no face detection involved.)`)
        return
      }
      patchSelectedSegment({ keyframes: result.keyframes })
      setSpeakerZoomNote(
        `${result.note} Energy-based punch-in on loud moments — no face detection involved.`,
      )
    } catch (err) {
      setSpeakerZoomNote(
        `Auto-zoom failed: ${err instanceof Error ? err.message : 'could not read the audio.'}`,
      )
    } finally {
      setSpeakerZoomBusy(false)
    }
  }

  // ---- TTS voice preview (item 35) ----

  async function previewTtsVoice(voice: string): Promise<void> {
    if (ttsPreviewBusy || ttsNotConfigured) return
    setTtsPreviewBusy(voice)
    setTtsPreviewNote(null)
    try {
      const result = await previewVoice(voice)
      if (!result.ok) {
        setTtsPreviewNote(result.error ?? 'Voice preview failed.')
        return
      }
      const url = URL.createObjectURL(result.blob)
      const audio = new Audio(url)
      audio.onended = () => URL.revokeObjectURL(url)
      await audio.play()
    } catch (err) {
      setTtsPreviewNote(
        `Voice preview failed: ${err instanceof Error ? err.message : 'the server could not be reached.'}`,
      )
    } finally {
      setTtsPreviewBusy(null)
    }
  }

  // ---- Timeline & playback helpers (items 42–48) ----

  function frameStep(dir: 1 | -1): void {
    seekTo(frameStepTime(playheadRef.current, exportFps, dir))
  }

  function selectAllPieces(): void {
    if (!edit) return
    setMultiIds(selectAllSegmentIds(edit))
  }

  function invertPieceSelection(): void {
    if (!edit) return
    setMultiIds(invertSelectionIds(edit, multiIdsRef.current))
  }

  /** Round 5 — cut one highlighted silence range (item 39). */
  function cutSilenceHighlight(start: number, end: number): void {
    const cur = editRef.current
    if (!cur) return
    patchEdit(() => deleteTimeRange(cur, start, end))
    setSilenceHl((prev) => (prev ?? []).filter((r) => !(r.start === start && r.end === end)))
  }

  async function exportEdit() {
    const sourceFile = project ? getProjectFile(project.id) : undefined
    if (!project || !sourceFile || !edit || exporting) return
    exportCancelRef.current = false
    setExporting(true)
    setExportProgress(0)
    setExportMessage(null)
    setNotice(null)
    // Round 4 — stabilization data for segments that asked for it
    // (only applied where it exists; the rest render unstabilized).
    const stabilization = new Map<string, { dx: number[]; dy: number[]; times: number[] }>()
    for (const [id, data] of stabDataRef.current) {
      if (data) stabilization.set(id, data)
    }
    const result = await renderEditorExport({
      sourceFile,
      edit,
      quality: exportQuality,
      resolution: exportRes,
      fps: exportFps,
      audioOnly: exportAudioOnly,
      withoutAudio: exportNoAudio,
      bgImageFile,
      bgImageFiles,
      camFiles,
      stabilization,
      musicFiles,
      pipFiles,
      pip2Files,
      onProgress: (elapsed, totalSeconds) =>
        setExportProgress(totalSeconds > 0 ? elapsed / totalSeconds : 0),
      isCancelled: () => exportCancelRef.current,
    })
    setExporting(false)
    if (result.ok) {
      const ext = exportAudioOnly
        ? result.mimeType.includes('mp4')
          ? 'm4a'
          : 'webm'
        : result.container === 'mp4'
          ? 'mp4'
          : 'webm'
      const name = `magician-clipper-edit.${ext}`
      const url = URL.createObjectURL(result.blob)
      // In-session history (item 61): the blob URL stays alive while
      // the tab lives, so the file can be re-downloaded below.
      setExportHistory((prev) => [
        {
          id: newId(),
          name,
          size: result.blob.size,
          seconds: result.seconds,
          url,
          container: exportAudioOnly ? result.mimeType : result.container,
          audioOnly: exportAudioOnly,
        },
        ...prev,
      ])
      const a = document.createElement('a')
      a.href = url
      a.download = name
      document.body.appendChild(a)
      a.click()
      a.remove()
      setExportMessage(
        `Export ready — ${exportAudioOnly ? 'audio only' : result.container === 'mp4' ? 'MP4' : 'WebM'} downloaded ` +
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
    kind: 'text' | 'sticker' | 'pip' | 'pip2' | 'shape',
    id: string,
    e: React.PointerEvent,
  ) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return
    e.preventDefault()
    e.stopPropagation()
    // Round 4 — locked overlay tracks cannot be dragged (item 20).
    const overlayTrack: TrackId =
      kind === 'text'
        ? 'text'
        : kind === 'sticker'
          ? 'stickers'
          : kind === 'shape'
            ? 'shapes'
            : kind
    if (isLocked(overlayTrack)) {
      setNotice(`The ${overlayTrack} track is locked — unlock it to move this overlay.`)
      return
    }
    const box = previewBoxRef.current
    const current = editRef.current
    if (!box || !current) return
    const rect = box.getBoundingClientRect()
    const startX = e.clientX
    const startY = e.clientY
    let moved = false
    const orig =
      kind === 'text'
        ? current.texts.find((t) => t.id === id)
        : kind === 'sticker'
          ? current.stickers.find((s) => s.id === id)
          : kind === 'shape'
            ? (current.shapes ?? []).find((s) => s.id === id)
            : kind === 'pip'
              ? current.pips.find((p) => p.id === id)
              : (current.pips2 ?? []).find((p) => p.id === id)
    if (!orig) return
    const origX = orig.x
    const origY = orig.y
    // Keyframes: dragging near a keyframe's time moves that keyframe,
    // otherwise the overlay's base position moves.
    // Round 5, item 1: PIP overlays carry motion-tracking keyframes too.
    const origKeyframes =
      kind === 'text' || kind === 'sticker' || kind === 'pip' || kind === 'pip2'
        ? ((orig as TextOverlay | StickerOverlay | PipOverlay).keyframes ?? [])
        : []
    const t01 =
      kind === 'text' || kind === 'sticker' || kind === 'pip' || kind === 'pip2'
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
      if (Math.abs(ev.clientX - startX) > 2 || Math.abs(ev.clientY - startY) > 2) {
        moved = true
      }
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
        // Round 4 — shape overlays (item 58): drag the shape's base
        // position, clamped inside the frame.
        if (kind === 'shape') {
          return {
            ...prev,
            shapes: (prev.shapes ?? []).map((s) =>
              s.id === id
                ? {
                    ...s,
                    x: Math.min(1 - (s.w ?? 0.25), Math.max(0, nx)),
                    y: Math.min(0.95, Math.max(0, ny)),
                  }
                : s,
            ),
          }
        }
        const list = kind === 'pip' ? prev.pips : (prev.pips2 ?? [])
        const pip = list.find((p) => p.id === id)
        const w = pip?.w ?? 0.32
        const moved = list.map((p) => {
          if (p.id !== id) return p
          if (dragKfIndex >= 0) {
            // Round 5, item 1: dragging a tracked PIP moves the nearest
            // keyframe (a centre position) by the drag delta.
            const kfs = [...(p.keyframes ?? [])]
            const kf = kfs[dragKfIndex]
            if (!kf) return p
            kfs[dragKfIndex] = {
              ...kf,
              x: Math.min(0.95, Math.max(0.05, kf.x + dx)),
              y: Math.min(0.95, Math.max(0.05, kf.y + dy)),
            }
            return { ...p, keyframes: kfs }
          }
          return { ...p, x: Math.min(1 - w, Math.max(0, nx)), y: Math.min(0.95, Math.max(0, ny)) }
        })
        return kind === 'pip' ? { ...prev, pips: moved } : { ...prev, pips2: moved }
      })
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      // One undo step for the whole drag (round 4 item 1).
      if (moved) pushHistoryNow()
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    setSelection({ kind, id })
  }

  /** Drag an overlay / music block along the timeline. */
  const onBlockPointerDown = (
    kind: 'text' | 'sticker' | 'pip' | 'pip2' | 'music' | 'shape',
    id: string,
    e: React.PointerEvent,
  ) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return
    e.preventDefault()
    e.stopPropagation()
    // Round 4 — locked tracks cannot be dragged (item 20).
    const blockTrack: TrackId =
      kind === 'text'
        ? 'text'
        : kind === 'sticker'
          ? 'stickers'
          : kind === 'shape'
            ? 'shapes'
            : kind === 'music'
              ? 'audio'
              : kind
    if (isLocked(blockTrack, kind === 'music' ? id : undefined)) {
      setNotice(`The ${blockTrack} track is locked — unlock it to move this block.`)
      return
    }
    const track = timelineRef.current
    const current = editRef.current
    if (!track || !current) return
    const rect = track.getBoundingClientRect()
    const totalDur = editDuration(current)
    if (totalDur <= 0 || rect.width <= 0) return
    const startX = e.clientX
    let moved = false
    const orig =
      kind === 'text'
        ? current.texts.find((t) => t.id === id)?.start ?? 0
        : kind === 'sticker'
          ? current.stickers.find((s) => s.id === id)?.start ?? 0
          : kind === 'shape'
            ? (current.shapes ?? []).find((s) => s.id === id)?.start ?? 0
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
          : kind === 'shape'
            ? (current.shapes ?? []).find((s) => s.id === id)?.duration ?? 0
            : kind === 'pip'
              ? current.pips.find((p) => p.id === id)?.duration ?? 0
              : kind === 'pip2'
                ? (current.pips2 ?? []).find((p) => p.id === id)?.duration ?? 0
                : current.music.find((m) => m.id === id)?.duration ?? 0
    const move = (ev: PointerEvent) => {
      if (Math.abs(ev.clientX - startX) > 2) moved = true
      const dt = ((ev.clientX - startX) / rect.width) * totalDur
      // Round 4 — magnetic snap (item 3): playhead, segment edges and
      // beat markers pull the block within 8 px.
      const next = snapTime(
        Math.min(Math.max(0, orig + dt), Math.max(0, totalDur - dur)),
      )
      setEdit((prev) => {
        if (!prev) return prev
        if (kind === 'text') {
          return { ...prev, texts: prev.texts.map((t) => (t.id === id ? { ...t, start: next } : t)) }
        }
        if (kind === 'sticker') {
          return { ...prev, stickers: prev.stickers.map((s) => (s.id === id ? { ...s, start: next } : s)) }
        }
        if (kind === 'shape') {
          return { ...prev, shapes: (prev.shapes ?? []).map((s) => (s.id === id ? { ...s, start: next } : s)) }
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
      // One undo step for the whole drag (round 4 item 1).
      if (moved) pushHistoryNow()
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
    // Round 5, item 1: motion-tracking keyframes move the PIP in the
    // preview exactly as in the export (pipVisualState); keyframed
    // positions are the centre of the frame (the tracked point).
    const vs = pipVisualState(p, Math.max(0, playhead - p.start))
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
          left: `${vs.x * 100}%`,
          top: `${vs.y * 100}%`,
          width: `${p.w * 100}%`,
          opacity: vs.opacity,
          mixBlendMode: p.blend ?? 'normal',
          visibility: active ? 'visible' : 'hidden',
          touchAction: 'none',
          transform: vs.centered ? 'translate(-50%, -50%)' : undefined,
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

  /** Round 4 — one text overlay in the HTML preview, mirroring the
   * export's drawTextOverlay math exactly (item 4): same font string
   * (fontPx from the preview height × visual scale), same stroke /
   * shadow / letter-spacing, align, line height, arc curve, bg
   * shapes, and karaoke word highlight (overlay-relative word times,
   * local >= w.start && local < w.end). */
  const renderTextOverlay = (t: TextOverlay) => {
    const local = playhead - t.start
    const active = local >= 0 && local < t.duration
    const vs = textVisualState(t, Math.max(0, local))
    if (vs.alpha <= 0 || vs.text.length === 0) return null
    const fontPx = Math.max(10, t.size * previewBox.h) * vs.scale
    const fontFamily = textFontFamily(t.font, t.customFontFamily)
    const fontStr = `${t.bold ? '700' : '400'} ${fontPx}px ${fontFamily}`
    const align = t.align ?? 'center'
    const lineHeightPx = fontPx * (t.lineHeight ?? 1.15)
    const lines = vs.text.split('\n')
    const lineWidths = lines.map((line) => measureTextWidth(line, fontStr))
    const maxW = Math.max(...lineWidths, 1)
    const totalH = lines.length * lineHeightPx
    const padX = fontPx * 0.3
    const padY = fontPx * 0.25
    const bgShape =
      (t.bgShape ?? 'none') !== 'none'
        ? t.bgShape
        : t.style === 'bar' || t.style === 'highlight'
          ? 'rounded'
          : 'none'
    const hasBg = bgShape === 'rounded' || bgShape === 'badge'
    const bw = hasBg ? maxW + padX * 2 : maxW
    const bh = hasBg ? totalH + padY * 2 : totalH
    const strokeW = Math.max(0, fontPx * (t.strokeWidth ?? 0.08))
    const shadow = t.shadow ?? 0
    const isOutline = t.style === 'outline'
    const badgeText = bgShape === 'badge'
    const textFill = badgeText ? '#111827' : t.color
    const bgFill =
      bgShape === 'badge'
        ? t.color
        : t.style === 'highlight' && (t.bgShape ?? 'none') === 'none'
          ? '#facc15'
          : 'rgba(0,0,0,0.55)'
    const useWords =
      karaokeOn &&
      !!t.words &&
      t.words.length > 0 &&
      lines.length === 1 &&
      t.animation !== 'typewriter'
    const isArc = t.curve === 'arc' && lines.length === 1 && !useWords
    // Round 5 — text effects (item 33) + 3D/outline gradient (item 9),
    // mirrored in the HTML preview with CSS so it matches the canvas
    // export (neon glow, long shadow, 3D extrusion, gradient fill).
    const effect = t.textEffect ?? 'none'
    const extrude = Math.max(0, Math.min(24, t.extrudeDepth ?? 4))
    const gradientFill = effect === 'gradient-fill' && !useWords && !isArc
    const effectShadow =
      effect === 'neon'
        ? `0 0 ${(fontPx * 0.5).toFixed(1)}px ${t.color}, 0 0 ${fontPx.toFixed(1)}px ${t.color}`
        : effect === 'long-shadow'
          ? Array.from({ length: 12 }, (_, i) => `${(i + 1) * 2}px ${(i + 1) * 2}px 0 rgba(0,0,0,${(0.05 + 0.25 * (1 - (i + 1) / 12)).toFixed(2)})`).join(', ')
          : effect === '3d'
            ? Array.from({ length: Math.max(1, extrude) }, (_, i) => `${i + 1}px ${i + 1}px 0 rgba(0,0,0,0.85)`).join(', ')
            : shadow > 0
              ? `0 ${fontPx * 0.05 * shadow}px ${fontPx * 0.2 * shadow}px rgba(0,0,0,0.6)`
              : 'none'
    // First line's middle, relative to the overlay box top (the box
    // is centred on cy, so the box top sits at cy - bh/2).
    const firstLineTopRel = hasBg
      ? padY + lineHeightPx / 2
      : -totalH / 2 + lineHeightPx / 2 + bh / 2
    const arcChars: { ch: string; x: number; y: number; angle: number }[] = []
    if (isArc) {
      const line = lines[0]
      const radius = 3 * fontPx
      const chars = [...line]
      const charWidths = chars.map((ch) => measureTextWidth(ch, fontStr))
      const totalW = charWidths.reduce((sum, w) => sum + w, 0)
      const totalAngle = totalW / radius
      let cursor = -totalAngle / 2
      for (let i = 0; i < chars.length; i++) {
        const halfAngle = charWidths[i] / 2 / radius
        const angle = cursor + halfAngle
        arcChars.push({
          ch: chars[i],
          x: bw / 2 + radius * Math.sin(angle),
          y: firstLineTopRel + radius - radius * Math.cos(angle),
          angle,
        })
        cursor += charWidths[i] / radius
      }
    }
    return (
      <div
        key={t.id}
        role="button"
        aria-label={`Text overlay: ${t.text}`}
        onPointerDown={(e) => onOverlayPointerDown('text', t.id, e)}
        onClick={() => setSelection({ kind: 'text', id: t.id })}
        className={`absolute cursor-move rounded ${
          selection?.kind === 'text' && selection.id === t.id ? 'ring-2 ring-white' : ''
        }`}
        style={{
          left: `${vs.x * 100}%`,
          top: `${vs.y * 100}%`,
          transform: 'translate(-50%, -50%)',
          width: `${bw}px`,
          height: isArc ? `${bh}px` : undefined,
          padding: hasBg ? `${padY}px ${padX}px` : undefined,
          fontSize: `${fontPx}px`,
          lineHeight: `${lineHeightPx}px`,
          letterSpacing: `${t.letterSpacing ?? 0}em`,
          fontFamily,
          fontWeight: t.bold ? 700 : 400,
          textAlign: align,
          color: gradientFill ? 'transparent' : isOutline ? 'transparent' : textFill,
          backgroundImage: gradientFill
            ? `linear-gradient(${t.color}, ${t.outlineGradient?.to ?? '#ffffff'})`
            : undefined,
          WebkitBackgroundClip: gradientFill ? 'text' : undefined,
          backgroundClip: gradientFill ? 'text' : undefined,
          backgroundColor: hasBg ? bgFill : undefined,
          borderRadius: hasBg
            ? bgShape === 'badge'
              ? `${bh / 2}px`
              : `${fontPx * 0.25}px`
            : undefined,
          WebkitTextStroke: isOutline
            ? `${strokeW}px ${t.outlineGradient?.from ?? (badgeText ? '#111827' : t.color)}`
            : effect === 'neon'
              ? `${Math.max(1, strokeW)}px ${t.color}`
              : strokeW > 0
                ? `${strokeW}px rgba(0,0,0,0.75)`
                : undefined,
          textShadow: effectShadow,
          opacity: vs.alpha,
          mixBlendMode: t.blend ?? 'normal',
          visibility: active ? 'visible' : 'hidden',
          touchAction: 'none',
          ...maskStyle(t.mask),
        }}
      >
        {isArc
          ? arcChars.map((c, i) => (
              <span
                key={i}
                style={{
                  position: 'absolute',
                  left: `${c.x}px`,
                  top: `${c.y}px`,
                  transform: `translate(-50%, -50%) rotate(${(c.angle * 180) / Math.PI}deg)`,
                  whiteSpace: 'pre',
                }}
              >
                {c.ch}
              </span>
            ))
          : useWords
            ? (t.words ?? []).map((w, i) => {
                const isCurrent = local >= w.start && local < w.end
                return (
                  <span key={i}>
                    {i > 0 ? ' ' : ''}
                    <span
                      style={
                        isCurrent
                          ? isOutline
                            ? { WebkitTextStroke: `${strokeW}px #facc15`, color: '#facc15' }
                            : { color: '#facc15' }
                          : undefined
                      }
                    >
                      {w.text}
                    </span>
                  </span>
                )
              })
            : lines.map((line, i) => <div key={i}>{line === '' ? ' ' : line}</div>)}
        {bgShape === 'underline' ? (
          <div
            aria-hidden="true"
            style={{
              position: 'absolute',
              left: `${hasBg ? padX : 0}px`,
              top: `${firstLineTopRel + (lines.length - 1) * lineHeightPx + fontPx * 0.55}px`,
              width: `${maxW}px`,
              height: `${Math.max(2, fontPx * 0.14)}px`,
              backgroundColor: t.color,
            }}
          />
        ) : null}
      </div>
    )
  }

  /** Round 4 — one shape overlay in the HTML preview, mirroring
   * drawShapeOverlay (item 49): keyframe interpolation, same
   * rounded-rect radius, same arrowhead geometry. */
  const renderShapeOverlay = (s: ShapeOverlay) => {
    const local = playhead - s.start
    const active = local >= 0 && local < s.duration
    const t01 = Math.max(0, Math.min(1, local / Math.max(0.1, s.duration)))
    const vs = interpolateKeyframes(s.keyframes ?? [], t01, {
      x: s.x,
      y: s.y,
      scale: 1,
      opacity: s.opacity ?? 1,
    })
    if (vs.opacity <= 0) return null
    const x = vs.x * previewBox.w
    const y = vs.y * previewBox.h
    const w = s.w * previewBox.w * vs.scale
    const h = s.h * previewBox.h * vs.scale
    const strokePx = Math.max(1, (s.strokeWidth ?? 0) * (previewBox.h / 720))
    const selected = selection?.kind === 'shape' && selection.id === s.id
    const isLine = s.kind === 'line' || s.kind === 'arrow'
    const arrowAngle = Math.atan2(h, w)
    const arrowHead = Math.max(8, Math.min(24, Math.hypot(w, h) * 0.15))
    return (
      <div
        key={s.id}
        role="button"
        aria-label={`Shape: ${s.kind}`}
        onPointerDown={(e) => onOverlayPointerDown('shape', s.id, e)}
        onClick={() => setSelection({ kind: 'shape', id: s.id })}
        className={`absolute cursor-move ${selected ? 'ring-2 ring-white' : ''}`}
        style={{
          left: `${x}px`,
          top: `${y}px`,
          width: `${Math.max(1, w)}px`,
          height: `${Math.max(1, h)}px`,
          backgroundColor: isLine ? undefined : s.fill,
          border: isLine ? undefined : `${strokePx}px solid ${s.stroke}`,
          borderRadius:
            s.kind === 'rect'
              ? `${Math.min(w, h) * 0.1}px`
              : s.kind === 'circle'
                ? '50%'
                : undefined,
          opacity: vs.opacity,
          mixBlendMode: s.blend ?? 'normal',
          visibility: active ? 'visible' : 'hidden',
          touchAction: 'none',
          ...maskStyle(s.mask),
        }}
      >
        {isLine ? (
          <svg
            width={Math.max(1, w)}
            height={Math.max(1, h)}
            style={{ display: 'block', overflow: 'visible' }}
          >
            <line
              x1={0}
              y1={0}
              x2={w}
              y2={h}
              stroke={s.stroke}
              strokeWidth={strokePx}
              strokeLinecap="round"
            />
            {s.kind === 'arrow' ? (
              <>
                <line
                  x1={w}
                  y1={h}
                  x2={w - arrowHead * Math.cos(arrowAngle - 0.45)}
                  y2={h - arrowHead * Math.sin(arrowAngle - 0.45)}
                  stroke={s.stroke}
                  strokeWidth={strokePx}
                  strokeLinecap="round"
                />
                <line
                  x1={w}
                  y1={h}
                  x2={w - arrowHead * Math.cos(arrowAngle + 0.45)}
                  y2={h - arrowHead * Math.sin(arrowAngle + 0.45)}
                  stroke={s.stroke}
                  strokeWidth={strokePx}
                  strokeLinecap="round"
                />
                <circle cx={w} cy={h} r={strokePx / 2} fill={s.stroke} />
              </>
            ) : null}
          </svg>
        ) : null}
      </div>
    )
  }

  const sourceW = project?.width ?? 640
  const sourceH = project?.height ?? 360
  const previewAspect =
    !edit || edit.ratio === 'original'
      ? `${sourceW} / ${sourceH}`
      : edit.ratio.replace(':', ' / ')
  const previewMaxWidth =
    !edit ||
    edit.ratio === 'original' ||
    edit.ratio === '4:3' ||
    edit.ratio === '16:9' ||
    edit.ratio === '21:9'
      ? 760
      : edit.ratio === '9:16' || edit.ratio === '2:3'
        ? 380
        : 520

  const rulerMarks = total > 0 ? [0, 0.25, 0.5, 0.75, 1] : []

  // Round 4 — merge is only offered when the multi-selection is
  // adjacent pieces (item 19).
  const multiAdjacent = (() => {
    if (!edit || multiIds.length < 2) return false
    const idxs = multiIds
      .map((id) => edit.segments.findIndex((s) => s.id === id))
      .filter((i) => i >= 0)
      .sort((a, b) => a - b)
    return (
      idxs.length === multiIds.length &&
      idxs.every((v, i) => i === 0 || v === idxs[i - 1] + 1)
    )
  })()

  // Round 4 — project picker list (items 62–63): search + sort.
  const visibleProjects = [...projects]
    .filter((p) => {
      const q = pickerQuery.trim().toLowerCase()
      if (!q) return true
      return p.title.toLowerCase().includes(q) || p.fileName.toLowerCase().includes(q)
    })
    .sort((a, b) => {
      if (pickerSort === 'title') return a.title.localeCompare(b.title)
      if (pickerSort === 'oldest') return a.createdAt.localeCompare(b.createdAt)
      if (pickerSort === 'duration')
        return (b.durationSeconds ?? -1) - (a.durationSeconds ?? -1)
      return b.createdAt.localeCompare(a.createdAt)
    })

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
              {/* Round 4 — undo / redo (item 1), disabled from the
                  history state. Ctrl+Z / Ctrl+Shift+Z work too. */}
              <span
                className="flex items-center rounded-xl border border-ink-border bg-ink-panel p-1"
                role="group"
                aria-label="Undo and redo"
              >
                <button
                  type="button"
                  onClick={undoEdit}
                  disabled={!canUndo}
                  title="Undo (Ctrl+Z)"
                  aria-label="Undo"
                  className="flex items-center justify-center rounded-lg px-2 py-1.5 text-[var(--color-text-muted)] hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Undo2 className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={redoEdit}
                  disabled={!canRedo}
                  title="Redo (Ctrl+Shift+Z)"
                  aria-label="Redo"
                  className="flex items-center justify-center rounded-lg px-2 py-1.5 text-[var(--color-text-muted)] hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Redo2 className="h-4 w-4" />
                </button>
              </span>
              <span className="flex items-center rounded-xl border border-ink-border bg-ink-panel p-1" role="group" aria-label="Export quality">
                {([720, 1080] as const).map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => {
                      setQuality(q)
                      setExportRes(q)
                    }}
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
              {/* Round 5 — autosave status (item 29) + Save now. */}
              <span
                className="flex items-center gap-1.5 text-xs text-[var(--color-text-muted)]"
                title={autosaveAt ? `Last autosaved ${formatProjectTimestamp(autosaveAt)}` : 'Autosave runs a few seconds after each change'}
              >
                <span className={`h-2 w-2 rounded-full ${autosaveAt ? 'bg-emerald-400' : 'bg-amber-300'}`} />
                {autosaveAt ? `Autosaved ${formatProjectTimestamp(autosaveAt)}` : 'Autosave on'}
              </span>
              <button type="button" onClick={saveNow} className="btn-ghost" title="Save the draft and a version snapshot now">
                <Save className="h-4 w-4" /> Save now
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
                  onClick={() => setShowExport(true)}
                  disabled={!videoUrl || !edit}
                  title={
                    !videoUrl
                      ? 'Re-select the source file to export'
                      : 'Choose frame rate, quality and resolution, then export'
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
      {pendingNote ? (
        <p className="mb-4 rounded-xl border border-ink-border bg-ink-panel px-4 py-3 text-sm text-[var(--color-text-muted)]">
          {pendingNote}
        </p>
      ) : null}
      {shareNote ? (
        <p className="mb-4 rounded-xl border border-ink-border bg-ink-panel px-4 py-3 text-sm text-[var(--color-text-muted)]">
          {shareNote}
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
            {/* Round 4 — project search + sort (item 63). */}
            <div className="mt-4 flex flex-wrap gap-2">
              <span className="relative min-w-0 flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--color-text-muted)]" />
                <input
                  type="text"
                  value={pickerQuery}
                  onChange={(e) => setPickerQuery(e.target.value)}
                  placeholder="Search projects…"
                  aria-label="Search projects"
                  className="w-full field pl-9"
                />
              </span>
              <select
                value={pickerSort}
                onChange={(e) =>
                  setPickerSort(e.target.value as 'newest' | 'oldest' | 'title' | 'duration')
                }
                aria-label="Sort projects"
                className="field"
              >
                <option value="newest">Newest first</option>
                <option value="oldest">Oldest first</option>
                <option value="title">Title A–Z</option>
                <option value="duration">Longest first</option>
              </select>
            </div>
            {visibleProjects.length === 0 ? (
              <p className="mt-4 text-sm text-[var(--color-text-muted)]">
                No projects match “{pickerQuery}”.
              </p>
            ) : (
              <ul className="mt-4 space-y-2">
                {visibleProjects.map((p) => (
                  <li
                    key={p.id}
                    className="flex items-center gap-3 rounded-xl border border-ink-border bg-ink-panel2 px-3 py-2.5"
                  >
                    <button
                      type="button"
                      onClick={() => navigate(`/editor?project=${p.id}`)}
                      className="flex min-w-0 flex-1 items-center gap-3 text-left"
                      aria-label={`Edit project ${p.title}`}
                    >
                      {p.thumbnail ? (
                        <img
                          src={p.thumbnail}
                          alt=""
                          className="h-12 w-[68px] shrink-0 rounded-lg object-cover"
                        />
                      ) : (
                        <span className="flex h-12 w-[68px] shrink-0 items-center justify-center rounded-lg bg-ink-panel">
                          <FileVideo className="h-5 w-5 text-brand-light" />
                        </span>
                      )}
                      <span className="min-w-0 flex-1">
                        {renamingId === p.id ? (
                          <span
                            className="block"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <input
                              type="text"
                              value={renameValue}
                              autoFocus
                              onChange={(e) => setRenameValue(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  renameProject(p.id, renameValue)
                                  setRenamingId(null)
                                }
                                if (e.key === 'Escape') setRenamingId(null)
                              }}
                              aria-label={`Rename ${p.title}`}
                              className="w-full field py-1.5"
                            />
                          </span>
                        ) : (
                          <span className="block truncate text-sm font-medium text-white">
                            {p.title}
                          </span>
                        )}
                        <span className="block truncate text-xs text-[var(--color-text-muted)]">
                          {pickerDetail(p)}
                        </span>
                      </span>
                    </button>
                    {renamingId === p.id ? (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            renameProject(p.id, renameValue)
                            setRenamingId(null)
                          }}
                          className="shrink-0 rounded-lg bg-brand px-3 py-1.5 text-xs font-semibold text-white"
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          onClick={() => setRenamingId(null)}
                          className="shrink-0 rounded-lg border border-ink-border px-3 py-1.5 text-xs text-[var(--color-text-muted)]"
                        >
                          Cancel
                        </button>
                      </>
                    ) : (
                      <span className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            const copy = duplicateProject(p.id)
                            if (copy) {
                              setNotice(`Duplicated “${p.title}” as “${copy.title}”.`)
                            }
                          }}
                          title={`Duplicate ${p.title}`}
                          aria-label={`Duplicate ${p.title}`}
                          className="rounded-lg border border-ink-border p-2 text-[var(--color-text-muted)] hover:text-white"
                        >
                          <Copy className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setRenamingId(p.id)
                            setRenameValue(p.title)
                          }}
                          title={`Rename ${p.title}`}
                          aria-label={`Rename ${p.title}`}
                          className="rounded-lg border border-ink-border px-2.5 py-2 text-xs text-[var(--color-text-muted)] hover:text-white"
                        >
                          Rename
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (
                              window.confirm(
                                `Delete “${p.title}” and its saved draft? This cannot be undone.`,
                              )
                            ) {
                              removeProject(p.id)
                            }
                          }}
                          title={`Delete ${p.title}`}
                          aria-label={`Delete ${p.title}`}
                          className="rounded-lg border border-red-500/50 p-2 text-red-300 hover:bg-red-500/10"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {/* Round 4 — storage usage + clear-all-drafts (item 64). */}
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-ink-border pt-3 text-xs text-[var(--color-text-muted)]">
              <span>
                {storageInfo
                  ? `Browser storage: ${formatBytes(storageInfo.usage)} of ${formatBytes(storageInfo.quota)} used`
                  : 'Browser storage: measuring…'}
              </span>
              <button
                type="button"
                onClick={clearAllDrafts}
                className="rounded-lg border border-red-500/50 px-3 py-1.5 text-xs font-medium text-red-300 hover:bg-red-500/10"
              >
                Clear all drafts
              </button>
            </div>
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
          {/* Round 4 — split-screen second video element (item 8):
              same source, seeked to segment[1]'s source time by the
              preview/export loop; hidden like the main video. */}
          <video
            ref={splitVideoRef}
            src={videoUrl}
            preload="auto"
            playsInline
            muted
            className="pointer-events-none absolute h-1 w-1 opacity-0"
          />
          {/* Round 5 — multi-cam angle B element (item 12): same
              timeline as angle A, driven by the playback tick;
              muted — audio always comes from angle A. */}
          <video
            ref={camVideoRef}
            src={edit?.camAngles?.bFileId ? camUrls.get(edit.camAngles.bFileId) : undefined}
            preload="auto"
            playsInline
            muted
            className="pointer-events-none absolute h-1 w-1 opacity-0"
            onSeeked={() => drawPreview()}
            onLoadedData={() => drawPreview()}
          />
          {/* Round 5 — hidden file pickers: background-replacement
              image (item 8), angle B file (item 12), project file (26). */}
          <input
            ref={bgSegInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              handleSegBgFile(e.target.files?.[0])
              e.target.value = ''
            }}
          />
          <input
            ref={camInputRef}
            type="file"
            accept="video/*"
            className="hidden"
            onChange={(e) => {
              handleCamBFile(e.target.files?.[0])
              e.target.value = ''
            }}
          />
          <input
            ref={projectImportRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={(e) => {
              void importProjectFile(e.target.files?.[0])
              e.target.value = ''
            }}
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
            onClick={handlePreviewClick}
          >
            <canvas ref={previewCanvasRef} className="absolute inset-0 h-full w-full" />
            {/* Round 4 — text overlays mirror the export's text math
                (same font string, stroke/shadow/letter-spacing,
                align, line height, arc, bg shapes, karaoke). */}
            {edit.texts.map((t) => renderTextOverlay(t))}
            {edit.stickers.map((s) => {
              const active = playhead >= s.start && playhead < s.start + s.duration
              const vs = stickerVisualState(s, Math.max(0, playhead - s.start))
              // Round 5 — sticker follows text (item 34): same math
              // as the export (text position + the sticker's offset).
              let leftPct = vs.x * 100
              let topPct = vs.y * 100
              if (s.followTextId) {
                const ft = edit.texts.find((t) => t.id === s.followTextId)
                if (ft && playhead >= ft.start && playhead < ft.start + ft.duration) {
                  const tvs = textVisualState(ft, Math.max(0, playhead - ft.start))
                  leftPct = (tvs.x + vs.x - 0.5) * 100
                  topPct = (tvs.y + vs.y - 0.5) * 100
                }
              }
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
                    left: `${leftPct}%`,
                    top: `${topPct}%`,
                    // Round 4 — spin animation rotates around the
                    // sticker centre, same as the export (item 50).
                    transform: `translate(-50%, -50%) scale(${vs.scale}) rotate(${vs.rotation}deg)`,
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
            {/* Round 4 — shape overlays (item 49), same math as the export. */}
            {(edit.shapes ?? []).map((s) => renderShapeOverlay(s))}
            {/* Round 4 — TikTok safe-zone guides (item 55), preview only. */}
            {edit.safeZones ? (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute rounded-lg border-2 border-dashed border-white/70"
                style={{ left: '6%', right: '6%', top: '12%', bottom: '22%' }}
              >
                <span className="absolute -top-5 left-0 rounded bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                  Safe zone
                </span>
              </div>
            ) : null}
            {/* Round 4 — manual crop box (item 4): drag the box to move
                it, drag the corner to resize (aspect locks to the
                output ratio unless Original). */}
            {cropActive && selectedSegment && cropBoxStyle() ? (
              <div
                aria-label="Crop box"
                onPointerDown={(e) => startCropDrag('move', e)}
                className="absolute cursor-move rounded border-2 border-white bg-white/10"
                style={cropBoxStyle() ?? undefined}
              >
                <span
                  role="button"
                  aria-label="Resize crop"
                  onPointerDown={(e) => startCropDrag('corner', e)}
                  className="absolute -bottom-2 -right-2 h-5 w-5 cursor-nwse-resize rounded border-2 border-white bg-brand"
                />
              </div>
            ) : null}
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
            <span className="flex shrink-0 items-center gap-1" role="group" aria-label="Frame step">
              <button
                type="button"
                onClick={() => frameStep(-1)}
                title="Previous frame"
                aria-label="Previous frame"
                className="rounded-lg border border-ink-border px-2 py-1 text-xs font-semibold text-[var(--color-text-muted)] hover:text-white"
              >
                −1f
              </button>
              <button
                type="button"
                onClick={() => frameStep(1)}
                title="Next frame"
                aria-label="Next frame"
                className="rounded-lg border border-ink-border px-2 py-1 text-xs font-semibold text-[var(--color-text-muted)] hover:text-white"
              >
                +1f
              </button>
            </span>
            <span className="shrink-0 text-xs text-white tabular-nums">
              {formatTimecode(playhead, exportFps)} · {formatDuration(playhead)} / {formatDuration(total)}
            </span>
            <span className="flex shrink-0 items-center gap-1" role="group" aria-label="Preview playback speed">
              {PREVIEW_SPEEDS.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setPreviewSpeed(s)}
                  aria-pressed={previewSpeed === s}
                  title={`Preview at ${s}× speed`}
                  className={`rounded-lg px-2 py-1 text-xs font-semibold ${
                    previewSpeed === s
                      ? 'bg-brand text-white'
                      : 'border border-ink-border text-[var(--color-text-muted)] hover:text-white'
                  }`}
                >
                  {s}×
                </button>
              ))}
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

          {/* Timeline — zoom + snap + multi-select (round 4, item 2). */}
          <div className="mt-6 flex flex-wrap items-center gap-2">
            <span
              className="flex items-center gap-1 rounded-xl border border-ink-border bg-ink-panel p-1"
              role="group"
              aria-label="Timeline zoom"
            >
              <button
                type="button"
                onClick={() =>
                  setPxPerSecond((p) =>
                    p <= 0 ? Math.max(10, effPx / 1.5) : Math.max(10, p / 1.5),
                  )
                }
                title="Zoom out"
                aria-label="Zoom out timeline"
                className="flex items-center justify-center rounded-lg px-2 py-1.5 text-[var(--color-text-muted)] hover:text-white"
              >
                <ZoomOut className="h-4 w-4" />
              </button>
              <input
                type="range"
                min={10}
                max={400}
                step={10}
                value={pxPerSecond > 0 ? pxPerSecond : Math.round(effPx)}
                onChange={(e) => setPxPerSecond(Number(e.target.value))}
                aria-label="Timeline zoom"
                className="w-28 accent-[#7C3AED]"
              />
              <button
                type="button"
                onClick={() =>
                  setPxPerSecond((p) =>
                    p <= 0 ? Math.min(400, effPx * 1.5) : Math.min(400, p * 1.5),
                  )
                }
                title="Zoom in"
                aria-label="Zoom in timeline"
                className="flex items-center justify-center rounded-lg px-2 py-1.5 text-[var(--color-text-muted)] hover:text-white"
              >
                <ZoomIn className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setPxPerSecond(0)}
                disabled={pxPerSecond === 0}
                title="Fit the whole timeline"
                className="rounded-lg px-2.5 py-1.5 text-xs font-semibold text-[var(--color-text-muted)] hover:text-white disabled:opacity-40"
              >
                Fit
              </button>
              {TIMELINE_ZOOM_PRESETS.filter((p) => p.id !== 'fit').map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setPxPerSecond(p.pxPerSecond ?? 0)}
                  aria-pressed={pxPerSecond === p.pxPerSecond}
                  title={`Timeline zoom ${p.label}`}
                  className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold ${
                    pxPerSecond === p.pxPerSecond
                      ? 'bg-brand text-white'
                      : 'text-[var(--color-text-muted)] hover:text-white'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </span>
            <span className="text-xs text-[var(--color-text-muted)] tabular-nums">
              {pxPerSecond > 0 ? `${Math.round(effPx)} px/s` : 'Fit to width'}
            </span>
            {/* Round 5 — select all / invert selection (item 48). */}
            <span className="flex items-center gap-1" role="group" aria-label="Selection">
              <button type="button" onClick={selectAllPieces} className="btn-ghost">
                Select all
              </button>
              <button type="button" onClick={invertPieceSelection} className="btn-ghost">
                Invert selection
              </button>
            </span>
            {/* Bulk action bar — appears when more than one piece is selected. */}
            {multiIds.length > 1 ? (
              <span
                className="ml-auto flex flex-wrap items-center gap-1 rounded-xl border border-brand/50 bg-brand/10 p-1"
                role="group"
                aria-label="Bulk actions for selected pieces"
              >
                <span className="px-2 text-xs font-semibold text-white">
                  {multiIds.length} selected
                </span>
                <button
                  type="button"
                  onClick={deleteMultiSegments}
                  className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-red-300 hover:bg-red-500/10"
                >
                  <Trash2 className="h-3.5 w-3.5" /> Delete
                </button>
                <button
                  type="button"
                  onClick={duplicateMultiSegments}
                  className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-white/10"
                >
                  <Copy className="h-3.5 w-3.5" /> Duplicate
                </button>
                <select
                  value={bulkFilter}
                  onChange={(e) => setBulkFilter(e.target.value as FilterId)}
                  aria-label="Filter to apply to selected pieces"
                  className="rounded-lg border border-ink-border bg-ink-panel px-2 py-1.5 text-xs text-white"
                >
                  {FILTERS.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => applyFilterToMulti(bulkFilter)}
                  className="rounded-lg px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-white/10"
                >
                  Apply filter
                </button>
                <button
                  type="button"
                  onClick={mergeSelectedSegments}
                  disabled={!multiAdjacent}
                  title={
                    multiAdjacent
                      ? 'Merge the selected adjacent pieces into one'
                      : 'Merge needs adjacent pieces'
                  }
                  className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <GitMerge className="h-3.5 w-3.5" /> Merge
                </button>
              </span>
            ) : null}
          </div>
          <div ref={timelineScrollRef} className="mt-2 overflow-x-auto rounded-lg">
            <div
              ref={timelineRef}
              className="relative select-none"
              style={{ width: `${Math.max(timelineWidth, total * effPx)}px`, minWidth: '100%' }}
            >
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
              {/* Snap points, shown on the ruler: piece edges (white
                  ticks) and beat markers (green ticks, item 7). */}
              {edit.segments.map((seg, i) => {
                if (i === 0) return null
                const st = segmentTimelineStart(edit, i)
                return (
                  <span
                    key={`edge-${seg.id}`}
                    aria-hidden="true"
                    className="absolute bottom-0 h-2.5 w-px bg-white/50"
                    style={{ left: `${total > 0 ? (st / total) * 100 : 0}%` }}
                  />
                )
              })}
              {edit.music.flatMap((m) =>
                (m.beats ?? []).map((b) => ({ t: m.start + b, id: `${m.id}:${b}` })),
              ).map((beat) => (
                <span
                  key={beat.id}
                  aria-hidden="true"
                  title={`Beat at ${formatDuration(beat.t)}`}
                  className="absolute bottom-0 h-2 w-px bg-emerald-400"
                  style={{ left: `${total > 0 ? (beat.t / total) * 100 : 0}%` }}
                />
              ))}
              {/* Loop region band (item 23, preview only). */}
              {edit.loopStart != null &&
              edit.loopEnd != null &&
              edit.loopEnd > edit.loopStart ? (
                <span
                  aria-hidden="true"
                  title={`Loop ${formatDuration(edit.loopStart)} – ${formatDuration(edit.loopEnd)}`}
                  className="absolute bottom-0 top-0 bg-brand/25"
                  style={{
                    left: `${total > 0 ? (edit.loopStart / total) * 100 : 0}%`,
                    width: `${total > 0 ? ((edit.loopEnd - edit.loopStart) / total) * 100 : 0}%`,
                  }}
                />
              ) : null}
              {/* Markers (item 21) — click to jump to the marker. */}
              {(edit.markers ?? []).map((mk) => (
                <button
                  key={mk.id}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    seekTo(mk.time)
                  }}
                  title={`${mk.label} — ${formatDuration(mk.time)} (click to jump)`}
                  aria-label={`Marker ${mk.label} at ${formatDuration(mk.time)}`}
                  className="absolute top-0 -translate-x-1/2 text-amber-300 hover:text-amber-200"
                  style={{ left: `${total > 0 ? (mk.time / total) * 100 : 0}%` }}
                >
                  <Flag className="h-3.5 w-3.5" />
                </button>
              ))}
            </div>

            {/* Round 4 — track header (item 22): lock / mute per track. */}
            <div className="mt-3 flex items-center gap-2">
              <span className="text-[11px] font-medium text-[var(--color-text-muted)]">Video</span>
              <button
                type="button"
                onClick={() => toggleTrackLock('video')}
                aria-pressed={lockedTracks.has('video')}
                title={lockedTracks.has('video') ? 'Unlock video track' : 'Lock video track'}
                className="flex items-center rounded-md border border-ink-border px-1.5 py-1 text-[var(--color-text-muted)] hover:text-white"
              >
                {lockedTracks.has('video') ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
              </button>
              <button
                type="button"
                onClick={() => toggleVideoMuted(!videoMuted)}
                aria-pressed={videoMuted}
                title={videoMuted ? 'Unmute video track' : 'Mute video track'}
                className="flex items-center rounded-md border border-ink-border px-1.5 py-1 text-[var(--color-text-muted)] hover:text-white"
              >
                {videoMuted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
              </button>
              {lockedTracks.has('video') ? (
                <span className="text-[11px] text-amber-200">Locked</span>
              ) : null}
              {videoMuted ? <span className="text-[11px] text-amber-200">Muted</span> : null}
            </div>
            <div className="relative mt-1 h-14 rounded-lg bg-ink-panel2">
              {/* Round 5 — silence highlights (item 39): amber bands
                  at the detected source times; after cuts they may
                  sit a little off — the list in the AI tab is exact. */}
              {(silenceHl ?? []).map((r, i) => (
                <span
                  key={`sil-${i}`}
                  aria-hidden="true"
                  title={r.label}
                  className="pointer-events-none absolute bottom-1 top-1 rounded bg-amber-400/25"
                  style={{
                    left: `${total > 0 ? (r.start / total) * 100 : 0}%`,
                    width: `${total > 0 ? ((r.end - r.start) / total) * 100 : 0}%`,
                  }}
                />
              ))}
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
                const selected = multiIds.includes(seg.id)
                const frozen = isFrozenSegment(seg)
                const transitionLabel =
                  seg.transition && seg.transition.type !== 'none'
                    ? TRANSITIONS.find((t) => t.id === seg.transition.type)?.label ?? seg.transition.type
                    : null
                return (
                  <button
                    key={seg.id}
                    type="button"
                    onClick={(e) => onSegmentClick(seg, i, e)}
                    onDoubleClick={() => {
                      if (seg.nested) setNestedViewId(seg.id)
                    }}
                    title={seg.note ? `Note: ${seg.note}` : undefined}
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
                    {/* Round 5 — nested badge (item 11) + note marker (item 47). */}
                    {seg.nested ? (
                      <span className="absolute bottom-1 right-1 rounded bg-brand px-1 text-[10px] font-semibold text-white" title="Nested sequence — double-click to edit in place">
                        Nested
                      </span>
                    ) : null}
                    {seg.note ? (
                      <span className="absolute bottom-1 left-1 flex h-4 w-4 items-center justify-center rounded-full bg-amber-400 text-[10px] font-bold text-black" title={seg.note}>
                        !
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
                    {/* Edge-drag trim handles (item 15) — not on freeze frames. */}
                    {!frozen ? (
                      <>
                        <span
                          role="button"
                          aria-label="Trim start of piece"
                          onPointerDown={(e) => startSegmentTrim(seg, 'left', e)}
                          className="absolute bottom-0 left-0 top-0 w-2.5 cursor-ew-resize bg-white/30 opacity-0 hover:opacity-100"
                        />
                        <span
                          role="button"
                          aria-label="Trim end of piece"
                          onPointerDown={(e) => startSegmentTrim(seg, 'right', e)}
                          className="absolute bottom-0 right-0 top-0 w-2.5 cursor-ew-resize bg-white/30 opacity-0 hover:opacity-100"
                        />
                      </>
                    ) : null}
                  </button>
                )
              })}
            </div>

            <div className="mt-3 flex items-center gap-2">
              <span className="text-[11px] font-medium text-[var(--color-text-muted)]">Audio</span>
              <button
                type="button"
                onClick={() => toggleTrackLock('audio')}
                aria-pressed={lockedTracks.has('audio')}
                title={lockedTracks.has('audio') ? 'Unlock audio track' : 'Lock audio track'}
                className="flex items-center rounded-md border border-ink-border px-1.5 py-1 text-[var(--color-text-muted)] hover:text-white"
              >
                {lockedTracks.has('audio') ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
              </button>
              {lockedTracks.has('audio') ? (
                <span className="text-[11px] text-amber-200">Locked</span>
              ) : null}
            </div>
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

            <div className="mt-3 flex items-center gap-2">
              <span className="text-[11px] font-medium text-[var(--color-text-muted)]">Text</span>
              <button
                type="button"
                onClick={() => toggleTrackLock('text')}
                aria-pressed={lockedTracks.has('text')}
                title={lockedTracks.has('text') ? 'Unlock text track' : 'Lock text track'}
                className="flex items-center rounded-md border border-ink-border px-1.5 py-1 text-[var(--color-text-muted)] hover:text-white"
              >
                {lockedTracks.has('text') ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
              </button>
              {lockedTracks.has('text') ? (
                <span className="text-[11px] text-amber-200">Locked</span>
              ) : null}
            </div>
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

            <div className="mt-3 flex items-center gap-2">
              <span className="text-[11px] font-medium text-[var(--color-text-muted)]">Stickers</span>
              <button
                type="button"
                onClick={() => toggleTrackLock('stickers')}
                aria-pressed={lockedTracks.has('stickers')}
                title={lockedTracks.has('stickers') ? 'Unlock stickers track' : 'Lock stickers track'}
                className="flex items-center rounded-md border border-ink-border px-1.5 py-1 text-[var(--color-text-muted)] hover:text-white"
              >
                {lockedTracks.has('stickers') ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
              </button>
              {lockedTracks.has('stickers') ? (
                <span className="text-[11px] text-amber-200">Locked</span>
              ) : null}
            </div>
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

            <div className="mt-3 flex items-center gap-2">
              <span className="text-[11px] font-medium text-[var(--color-text-muted)]">Shapes</span>
              <button
                type="button"
                onClick={() => toggleTrackLock('shapes')}
                aria-pressed={lockedTracks.has('shapes')}
                title={lockedTracks.has('shapes') ? 'Unlock shapes track' : 'Lock shapes track'}
                className="flex items-center rounded-md border border-ink-border px-1.5 py-1 text-[var(--color-text-muted)] hover:text-white"
              >
                {lockedTracks.has('shapes') ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
              </button>
              {lockedTracks.has('shapes') ? (
                <span className="text-[11px] text-amber-200">Locked</span>
              ) : null}
            </div>
            <div className="relative mt-1 h-10 rounded-lg bg-ink-panel2">
              {(edit.shapes ?? []).map((s) => {
                const left = total > 0 ? (s.start / total) * 100 : 0
                const width = total > 0 ? (s.duration / total) * 100 : 0
                const selected = selection?.kind === 'shape' && selection.id === s.id
                return (
                  <div
                    key={s.id}
                    role="button"
                    aria-label={`Shape: ${s.kind}`}
                    onPointerDown={(e) => onBlockPointerDown('shape', s.id, e)}
                    onClick={() => setSelection({ kind: 'shape', id: s.id })}
                    className={`absolute bottom-1 top-1 flex cursor-move items-center justify-center overflow-hidden rounded-md border px-2 text-xs text-white ${
                      selected ? 'border-white bg-brand/60 ring-2 ring-brand' : 'border-ink-border bg-fuchsia-600/40'
                    }`}
                    style={{ left: `${left}%`, width: `calc(${width}% - 2px)` }}
                  >
                    <span className="truncate">{s.kind}</span>
                  </div>
                )
              })}
            </div>

            <div className="mt-3 flex items-center gap-2">
              <span className="text-[11px] font-medium text-[var(--color-text-muted)]">Picture-in-picture</span>
              <button
                type="button"
                onClick={() => toggleTrackLock('pip')}
                aria-pressed={lockedTracks.has('pip')}
                title={lockedTracks.has('pip') ? 'Unlock picture-in-picture track' : 'Lock picture-in-picture track'}
                className="flex items-center rounded-md border border-ink-border px-1.5 py-1 text-[var(--color-text-muted)] hover:text-white"
              >
                {lockedTracks.has('pip') ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
              </button>
              {lockedTracks.has('pip') ? (
                <span className="text-[11px] text-amber-200">Locked</span>
              ) : null}
            </div>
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

            <div className="mt-3 flex items-center gap-2">
              <span className="text-[11px] font-medium text-[var(--color-text-muted)]">Overlay video 2</span>
              <button
                type="button"
                onClick={() => toggleTrackLock('pip2')}
                aria-pressed={lockedTracks.has('pip2')}
                title={lockedTracks.has('pip2') ? 'Unlock overlay video 2 track' : 'Lock overlay video 2 track'}
                className="flex items-center rounded-md border border-ink-border px-1.5 py-1 text-[var(--color-text-muted)] hover:text-white"
              >
                {lockedTracks.has('pip2') ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
              </button>
              {lockedTracks.has('pip2') ? (
                <span className="text-[11px] text-amber-200">Locked</span>
              ) : null}
            </div>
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
            </div>
          </div>
          {/* Markers + loop region (items 21, 23). */}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={markerLabel}
              onChange={(e) => setMarkerLabel(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') addMarker()
              }}
              placeholder="Marker label (optional)"
              aria-label="Marker label"
              className="field w-44 py-2 text-xs"
            />
            <button type="button" onClick={addMarker} className="btn-ghost">
              <Flag className="h-4 w-4" /> Add marker at playhead
            </button>
            {(edit.markers ?? []).map((mk) => (
              <span
                key={mk.id}
                className="inline-flex items-center gap-1 rounded-lg border border-ink-border bg-ink-panel2 px-2 py-1 text-xs text-white"
              >
                <button
                  type="button"
                  onClick={() => seekTo(mk.time)}
                  title={`Jump to ${mk.label} (${formatDuration(mk.time)})`}
                  className="inline-flex items-center gap-1 hover:text-brand-light"
                >
                  <Flag className="h-3.5 w-3.5 text-amber-300" /> {mk.label} ·{' '}
                  {formatDuration(mk.time)}
                </button>
                <button
                  type="button"
                  onClick={() => deleteMarker(mk.id)}
                  aria-label={`Delete marker ${mk.label}`}
                  className="text-[var(--color-text-muted)] hover:text-red-300"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </span>
            ))}
            <span
              className="ml-auto flex flex-wrap items-center gap-1"
              role="group"
              aria-label="Loop region"
            >
              <button
                type="button"
                onClick={setLoopIn}
                className="btn-ghost"
                title="Loop from the playhead"
              >
                <Repeat className="h-4 w-4" /> Loop in
              </button>
              <button
                type="button"
                onClick={setLoopOut}
                className="btn-ghost"
                title="Loop to the playhead"
              >
                <Repeat className="h-4 w-4" /> Loop out
              </button>
              {edit.loopStart != null && edit.loopEnd != null ? (
                <span className="text-xs text-white tabular-nums">
                  {formatDuration(edit.loopStart)} – {formatDuration(edit.loopEnd)}
                </span>
              ) : null}
              <button
                type="button"
                onClick={clearLoop}
                disabled={edit.loopStart == null && edit.loopEnd == null}
                className="btn-ghost disabled:opacity-40"
              >
                Clear loop
              </button>
            </span>
          </div>
          <p className="mt-2 text-xs text-[var(--color-text-muted)]">
            Tap a piece to select it (Ctrl/Cmd-click toggles, Shift-click selects a range).
            Drag a piece&apos;s edges to trim it. Drag text, sticker, shape, picture-in-picture
            and music blocks to move them on the timeline. Blocks snap to the playhead, piece
            edges and beat markers within 8 px — the snap points are marked on the ruler.
            Click the ruler to seek.
          </p>

          {/* Round 5 — nested sequence in-place view (item 11). */}
          {nestedViewId && edit ? (() => {
            const nestedSeg = edit.segments.find((s) => s.id === nestedViewId)
            if (!nestedSeg?.nested) return null
            const inner = nestedSeg.nested.segments
            return (
              <div className="mt-4 rounded-2xl border border-brand/50 bg-brand/10 p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-white">Nested sequence</span>
                  <span className="text-xs text-[var(--color-text-muted)]">
                    {inner.length} piece{inner.length === 1 ? '' : 's'} inside — the export flattens it (max depth 1).
                  </span>
                  <span className="ml-auto flex gap-2">
                    <button type="button" onClick={() => unnestSegment(nestedSeg.id)} className="btn-ghost">
                      Flatten into main timeline
                    </button>
                    <button type="button" onClick={() => setNestedViewId(null)} className="rounded-xl bg-brand px-4 py-2 text-sm font-medium text-white">
                      Back to main timeline
                    </button>
                  </span>
                </div>
                <ul className="mt-3 space-y-1">
                  {inner.map((s, i) => (
                    <li key={s.id} className="flex items-center gap-2 rounded-lg border border-ink-border bg-ink-panel2 px-3 py-2 text-xs text-white">
                      <span className="min-w-0 flex-1 truncate">
                        Piece {i + 1} · {formatDuration(s.sourceStart)}–{formatDuration(s.sourceEnd)} · {formatDuration(segmentTimelineLength(s))}
                      </span>
                      <button type="button" onClick={() => deleteNestedPiece(s.id)} className="shrink-0 text-red-300 hover:text-red-200">
                        Remove
                      </button>
                    </li>
                  ))}
                </ul>
                <p className="mt-2 text-xs text-[var(--color-text-muted)]">
                  Editing inside a nested sequence is limited to removing pieces here — change
                  a piece's speed, filter or text by flattening it back first. The preview
                  shows the nested piece as plain footage.
                </p>
              </div>
            )
          })() : null}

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
              <div className="space-y-4">
                <p className="text-sm text-[var(--color-text-muted)]">
                  One-tap looks — a template sets the filter, transitions, text style and motion
                  for the whole edit. You can still change any piece afterwards.
                </p>
                {/* Round 4 — template categories (item 53). */}
                <div>
                  <span className="text-xs text-[var(--color-text-muted)]">Category</span>
                  <span className="mt-2 flex flex-wrap gap-1" role="group" aria-label="Template category">
                    {['All', ...TEMPLATE_CATEGORIES].map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setTemplateCategory(c)}
                        aria-pressed={templateCategory === c}
                        className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                          templateCategory === c
                            ? 'bg-brand text-white'
                            : 'border border-ink-border bg-ink-panel2 text-[var(--color-text-muted)]'
                        }`}
                      >
                        {c}
                      </button>
                    ))}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {EDIT_TEMPLATES.filter(
                    (t) => templateCategory === 'All' || t.category === templateCategory,
                  ).map((t) => (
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
                      <span className="mt-1 block text-[11px] font-semibold text-brand-light">
                        {t.category}
                      </span>
                    </button>
                  ))}
                </div>
                {/* Round 4 — save the current edit as a custom template (item 52). */}
                <div className="space-y-2 rounded-xl border border-ink-border bg-ink-panel2 p-3">
                  <span className="text-xs font-medium text-white">Save this edit as a template</span>
                  <div className="flex flex-wrap gap-2">
                    <input
                      type="text"
                      value={newTemplateName}
                      onChange={(e) => setNewTemplateName(e.target.value)}
                      placeholder="Template name…"
                      aria-label="New template name"
                      className="min-w-0 flex-1 field"
                    />
                    <select
                      value={newTemplateCategory}
                      onChange={(e) => setNewTemplateCategory(e.target.value)}
                      aria-label="New template category"
                      className="field"
                    >
                      {TEMPLATE_CATEGORIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={saveCurrentAsTemplate}
                      disabled={!newTemplateName.trim()}
                      className="rounded-xl bg-brand px-4 py-2.5 text-sm font-medium text-white disabled:opacity-40"
                    >
                      Save template
                    </button>
                  </div>
                  {templateNote ? (
                    <p className="text-xs text-[var(--color-text-muted)]">{templateNote}</p>
                  ) : null}
                </div>
                {/* Round 4 — your saved templates (item 51). */}
                {userTemplates.length > 0 ? (
                  <div className="space-y-2">
                    <span className="text-xs font-medium text-white">Your templates</span>
                    <ul className="space-y-2">
                      {userTemplates
                        .filter(
                          (t) => templateCategory === 'All' || t.category === templateCategory,
                        )
                        .map((t) => (
                          <li
                            key={t.id}
                            className="flex items-center gap-2 rounded-xl border border-ink-border bg-ink-panel2 p-3"
                          >
                            <button
                              type="button"
                              onClick={() => applyUserTemplate(t)}
                              className="min-w-0 flex-1 text-left"
                            >
                              <span className="block truncate text-sm font-medium text-white">
                                {t.name}
                              </span>
                              <span className="block text-xs text-[var(--color-text-muted)]">
                                {t.category} · {new Date(t.createdAt).toLocaleDateString()}
                              </span>
                            </button>
                            <button
                              type="button"
                              onClick={() => deleteUserTemplateById(t.id)}
                              className="inline-flex shrink-0 items-center gap-1 text-xs text-red-300"
                            >
                              <Trash2 className="h-3.5 w-3.5" /> Delete
                            </button>
                          </li>
                        ))}
                    </ul>
                  </div>
                ) : null}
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
                      <p className="text-xs text-[var(--color-text-muted)]">
                        Transitions live in the <span className="font-semibold text-white">Transitions</span> tab
                        above — pick this piece&apos;s incoming transition there.
                      </p>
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
                  {/* Round 4 — named speed presets (item 16) + full
                      0.1x–100x range. Jump Cut splits the piece into
                      1 s pieces instead of changing speed. */}
                  <div>
                    <span className="text-xs text-[var(--color-text-muted)]">Speed presets</span>
                    <span className="mt-2 flex flex-wrap gap-1" role="group" aria-label="Speed presets">
                      {SPEED_PRESETS.map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => {
                            if (p.speed != null) {
                              patchSelectedSegment({ speed: p.speed })
                              return
                            }
                            if (isFrozenSegment(selectedSegment)) {
                              setNotice('Jump Cut does not work on a freeze frame.')
                              return
                            }
                            const len = selectedSegmentLength
                            if (len <= 1) {
                              setNotice(
                                'This piece is already 1 second or shorter — nothing to jump-cut.',
                              )
                              return
                            }
                            const times: number[] = []
                            for (
                              let t = selectedSegmentStart + 1;
                              t < selectedSegmentStart + len - 0.3;
                              t += 1
                            ) {
                              times.push(t)
                            }
                            if (times.length === 0) return
                            patchEdit((prev) =>
                              pruneZeroLengthSegments(splitAtTimes(prev, times)),
                            )
                            setNotice(
                              `Jump Cut split this piece into ${times.length + 1} one-second pieces.`,
                            )
                          }}
                          className="rounded-lg border border-ink-border bg-ink-panel2 px-3 py-1.5 text-xs font-semibold text-[var(--color-text-muted)] hover:text-white"
                        >
                          {p.label}
                          {p.speed != null ? ` · ${p.speed}×` : ''}
                        </button>
                      ))}
                    </span>
                  </div>
                  <label className="block">
                    <span className="flex items-center justify-between text-xs text-[var(--color-text-muted)]">
                      <span>Exact speed (0.1×–100×)</span>
                      <span className="text-white tabular-nums">{selectedSegment.speed}×</span>
                    </span>
                    <span className="mt-1 flex items-center gap-2">
                      <input
                        type="range"
                        min={0.1}
                        max={100}
                        step={0.1}
                        value={Math.min(100, Math.max(0.1, selectedSegment.speed))}
                        onChange={(e) =>
                          patchSelectedSegment({ speed: Number(e.target.value) })
                        }
                        aria-label="Exact speed"
                        className="w-full accent-[#7C3AED]"
                      />
                      <input
                        type="number"
                        min={0.1}
                        max={100}
                        step={0.1}
                        value={selectedSegment.speed}
                        onChange={(e) => {
                          const v = Number(e.target.value)
                          if (Number.isFinite(v)) {
                            patchSelectedSegment({
                              speed: Math.min(100, Math.max(0.1, v)),
                            })
                          }
                        }}
                        aria-label="Exact speed value"
                        className="field w-20 py-1.5 text-xs"
                      />
                    </span>
                  </label>
                  {/* Round 5 — Bezier velocity curve (item 2) + speed-ramp presets (59). */}
                  <div className="space-y-2 rounded-xl border border-ink-border bg-ink-panel2 p-3">
                    <span className="text-xs font-medium text-white">Velocity curve — custom speed ramp</span>
                    <p className="text-xs text-[var(--color-text-muted)]">
                      Drag the points: left is the start of the piece, right is the end; top
                      is 10×, bottom is 0.1× (log scale). Overrides the named speed curve
                      above while it is set. Double-click a point to delete it.
                    </p>
                    <PointsCurveEditor points={velocityEditorPoints()} onChange={setVelocityPoints} ariaLabel="Velocity curve for this piece" />
                    <div className="flex flex-wrap gap-2">
                      <button type="button" onClick={addVelocityPoint} className="btn-ghost">Add point</button>
                      <button type="button" onClick={() => patchSelectedSegment({ velocityCurve: null })} disabled={!selectedSegment.velocityCurve} className="btn-ghost disabled:opacity-40">Clear curve</button>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <input type="text" value={rampName} onChange={(e) => setRampName(e.target.value)} placeholder="Ramp preset name" aria-label="Speed-ramp preset name" className="field w-40 py-1.5 text-xs" />
                      <button type="button" onClick={saveCurrentRampPreset} className="btn-ghost">Save ramp as preset</button>
                    </div>
                    {rampPresets.length > 0 ? (
                      <div className="flex flex-wrap gap-1">
                        {rampPresets.map((p) => (
                          <span key={p.id} className="inline-flex items-center gap-1 rounded-lg border border-ink-border bg-ink-panel px-2 py-1 text-xs text-white">
                            <button type="button" onClick={() => applyRampPreset(p.id)} className="hover:text-brand-light">{p.name}</button>
                            <button type="button" onClick={() => deleteRampPresetById(p.id)} aria-label={`Delete ramp preset ${p.name}`} className="text-[var(--color-text-muted)] hover:text-red-300"><X className="h-3.5 w-3.5" /></button>
                          </span>
                        ))}
                      </div>
                    ) : null}
                    <div className="flex flex-wrap items-center gap-2 border-t border-ink-border pt-2">
                      <button type="button" onClick={() => void runSpeakerZoom()} disabled={speakerZoomBusy} className="btn-ghost disabled:opacity-40">
                        {speakerZoomBusy ? 'Measuring…' : 'Auto-zoom on speaker change'}
                      </button>
                      <span className="text-xs text-[var(--color-text-muted)]">Energy-based punch-in on loud moments — not face detection.</span>
                    </div>
                    {speakerZoomNote ? <p className="text-xs text-[var(--color-text-muted)]">{speakerZoomNote}</p> : null}
                  </div>
                  {/* Round 4 — manual crop + fine rotate (item 4). */}
                  {isFrozenSegment(selectedSegment) ? null : (
                    <div className="space-y-2 rounded-xl border border-ink-border bg-ink-panel2 p-3">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-medium text-white">
                          Crop & fine rotate
                        </span>
                        <button
                          type="button"
                          onClick={() => setCropActive(!cropActive)}
                          aria-pressed={cropActive}
                          className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                            cropActive
                              ? 'bg-brand text-white'
                              : 'border border-ink-border bg-ink-panel2 text-[var(--color-text-muted)]'
                          }`}
                        >
                          {cropActive ? 'Done' : 'Crop'}
                        </button>
                      </div>
                      <p className="text-xs text-[var(--color-text-muted)]">
                        {cropActive
                          ? 'Drag the white box on the preview to move it, drag its corner to resize it. The aspect locks to the output ratio unless the ratio is Original.'
                          : 'Crop this piece to a smaller frame — tap Crop, then drag the box on the preview.'}
                      </p>
                      {selectedSegment.crop &&
                      (selectedSegment.crop.x !== 0 ||
                        selectedSegment.crop.y !== 0 ||
                        selectedSegment.crop.w !== 1 ||
                        selectedSegment.crop.h !== 1) ? (
                        <button
                          type="button"
                          onClick={() =>
                            patchSelectedSegment({ crop: { x: 0, y: 0, w: 1, h: 1 } })
                          }
                          className="rounded-lg border border-ink-border px-3 py-1.5 text-xs text-[var(--color-text-muted)] hover:text-white"
                        >
                          Reset crop
                        </button>
                      ) : null}
                      <ColorSlider
                        label="Fine rotate"
                        value={selectedSegment.fineRotate ?? 0}
                        min={-45}
                        max={45}
                        step={1}
                        display={`${(selectedSegment.fineRotate ?? 0).toFixed(0)}°`}
                        onChange={(v) => patchSelectedSegment({ fineRotate: v })}
                      />
                    </div>
                  )}
                  {/* Round 4 — video keyframes (item 17). */}
                  {isFrozenSegment(selectedSegment) ? null : (
                    <div className="space-y-2 rounded-xl border border-ink-border bg-ink-panel2 p-3">
                      <span className="text-xs font-medium text-white">Video keyframes</span>
                      <div>
                        <button
                          type="button"
                          onClick={addVideoKeyframe}
                          className="btn-ghost"
                        >
                          <Plus className="h-4 w-4" /> Add keyframe at playhead
                        </button>
                      </div>
                      {(selectedSegment.keyframes ?? []).length === 0 ? (
                        <p className="text-xs text-[var(--color-text-muted)]">
                          No keyframes yet — a keyframe saves this piece&apos;s position, scale,
                          opacity and rotation at the playhead, and the piece moves between
                          keyframes.
                        </p>
                      ) : (
                        <ul className="space-y-2">
                          {(selectedSegment.keyframes ?? []).map((kf, i) => (
                            <li
                              key={i}
                              className="space-y-2 rounded-lg border border-ink-border bg-ink-panel px-3 py-2"
                            >
                              <span className="flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setSelectedVideoKf(selectedVideoKf === i ? null : i)
                                  }
                                  className="text-xs text-white tabular-nums"
                                >
                                  {Math.round(kf.t * 100)}% · x {kf.x.toFixed(2)} · y{' '}
                                  {kf.y.toFixed(2)} · {kf.scale.toFixed(2)}× ·{' '}
                                  {Math.round(kf.opacity * 100)}%
                                </button>
                                <button
                                  type="button"
                                  onClick={() => deleteVideoKeyframe(i)}
                                  className="ml-auto inline-flex items-center gap-1 text-xs text-red-300"
                                >
                                  <Trash2 className="h-3.5 w-3.5" /> Delete
                                </button>
                              </span>
                              {selectedVideoKf === i ? (
                                <span className="block space-y-2">
                                  <ColorSlider
                                    label="X offset"
                                    value={kf.x}
                                    min={-0.5}
                                    max={0.5}
                                    step={0.01}
                                    display={kf.x.toFixed(2)}
                                    onChange={(v) => patchVideoKeyframe(i, { x: v })}
                                  />
                                  <ColorSlider
                                    label="Y offset"
                                    value={kf.y}
                                    min={-0.5}
                                    max={0.5}
                                    step={0.01}
                                    display={kf.y.toFixed(2)}
                                    onChange={(v) => patchVideoKeyframe(i, { y: v })}
                                  />
                                  <ColorSlider
                                    label="Scale"
                                    value={kf.scale}
                                    min={0.5}
                                    max={2}
                                    step={0.05}
                                    display={`${Math.round(kf.scale * 100)}%`}
                                    onChange={(v) => patchVideoKeyframe(i, { scale: v })}
                                  />
                                  <ColorSlider
                                    label="Opacity"
                                    value={kf.opacity}
                                    min={0}
                                    max={1}
                                    step={0.05}
                                    display={`${Math.round(kf.opacity * 100)}%`}
                                    onChange={(v) => patchVideoKeyframe(i, { opacity: v })}
                                  />
                                  <ColorSlider
                                    label="Rotate"
                                    value={kf.rotate}
                                    min={-180}
                                    max={180}
                                    step={1}
                                    display={`${kf.rotate.toFixed(0)}°`}
                                    onChange={(v) => patchVideoKeyframe(i, { rotate: v })}
                                  />
                                </span>
                              ) : null}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                  {/* Round 4 — stabilization (item 11, limited browser
                      form): the toggle stays off until motion data exists. */}
                  {isFrozenSegment(selectedSegment) ? null : (
                    <div className="space-y-2 rounded-xl border border-ink-border bg-ink-panel2 p-3">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-medium text-white">Stabilization</span>
                        <button
                          type="button"
                          onClick={() =>
                            patchSelectedSegment({
                              stabilize: !(selectedSegment.stabilize ?? false),
                            })
                          }
                          disabled={!stabReadyIds.has(selectedSegment.id)}
                          aria-pressed={selectedSegment.stabilize ?? false}
                          title={
                            stabReadyIds.has(selectedSegment.id)
                              ? undefined
                              : 'Analyse camera motion first — the toggle stays off until motion data exists'
                          }
                          className={`rounded-lg px-3 py-1.5 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-40 ${
                            selectedSegment.stabilize
                              ? 'bg-brand text-white'
                              : 'border border-ink-border bg-ink-panel2 text-[var(--color-text-muted)]'
                          }`}
                        >
                          {selectedSegment.stabilize ? 'On' : 'Off'}
                        </button>
                      </div>
                      {!stabReadyIds.has(selectedSegment.id) ? (
                        <button
                          type="button"
                          onClick={() => void analyseStabilization(selectedSegment)}
                          disabled={stabBusy}
                          className="btn-ghost disabled:opacity-40"
                        >
                          {stabBusy ? 'Measuring…' : 'Analyse camera motion'}
                        </button>
                      ) : null}
                      {stabNote ? (
                        <p className="text-xs text-[var(--color-text-muted)]">{stabNote}</p>
                      ) : null}
                      <p className="text-xs text-[var(--color-text-muted)]">
                        Limited browser smoothing — the picture is counter-moved inside a 10%
                        crop margin. It is not CapCut-grade stabilization.
                      </p>
                    </div>
                  )}
                  {/* Round 4 — face-aware auto zoom (item 66). */}
                  {isFrozenSegment(selectedSegment) ? null : (
                    <div className="space-y-2 rounded-xl border border-ink-border bg-ink-panel2 p-3">
                      <span className="text-xs font-medium text-white">
                        Face-aware auto zoom
                      </span>
                      <div>
                        <button
                          type="button"
                          onClick={() => void applyFaceZoom(selectedSegment)}
                          className="btn-ghost"
                        >
                          <Wand2 className="h-4 w-4" /> Zoom into the face (1.6×)
                        </button>
                      </div>
                      {faceZoomNote ? (
                        <p className="text-xs text-[var(--color-text-muted)]">{faceZoomNote}</p>
                      ) : null}
                    </div>
                  )}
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
                        {/* Round 5 — background replacement image (item 8). */}
                        {(selectedSegment.bgMode ?? 'cutout') === 'cutout' ? (
                          <div className="space-y-2">
                            <span className="text-xs text-[var(--color-text-muted)]">Background image (behind the cutout person)</span>
                            <div className="flex flex-wrap items-center gap-2">
                              <button type="button" onClick={() => pickSegBgImage(selectedSegment.id)} className="btn-ghost">
                                <ImageIcon className="h-4 w-4" /> {selectedSegment.bgImageId ? 'Change background image' : 'Choose background image'}
                              </button>
                              {selectedSegment.bgImageId ? (
                                <button type="button" onClick={clearSegBgImage} className="text-xs text-red-300">Remove</button>
                              ) : null}
                            </div>
                            <p className="text-xs text-[var(--color-text-muted)]">
                              {selectedSegment.bgImageId ? 'Image set — it shows behind the person in preview and export.' : 'No image — the cutout background stays black.'}
                            </p>
                          </div>
                        ) : null}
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
                  {/* Round 5 — clip note (47), clip info (46), nested (11). */}
                  <label className="block">
                    <span className="text-xs text-[var(--color-text-muted)]">Clip note — shows as an amber marker on the timeline</span>
                    <input type="text" value={selectedSegment.note ?? ''}
                      onChange={(e) => patchSelectedSegment({ note: e.target.value })}
                      placeholder="e.g. keep this take, fix the audio here…"
                      aria-label="Clip note" className="mt-1 w-full field" />
                  </label>
                  <div className="space-y-2 rounded-xl border border-ink-border bg-ink-panel2 p-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-medium text-white">Clip info</span>
                      <button type="button" onClick={() => void probeClip()} disabled={probeBusy} className="btn-ghost disabled:opacity-40">
                        {probeBusy ? 'Probing…' : clipProbe ? 'Re-probe' : 'Probe source file'}
                      </button>
                      <button type="button" onClick={makeNested} className="btn-ghost">Make nested</button>
                      {selectedSegment.nested ? (
                        <>
                          <button type="button" onClick={() => setNestedViewId(selectedSegment.id)} className="btn-ghost">Edit nested</button>
                          <button type="button" onClick={() => unnestSegment(selectedSegment.id)} className="btn-ghost">Flatten</button>
                        </>
                      ) : null}
                    </div>
                    {clipProbe ? (
                      <p className="text-xs text-[var(--color-text-muted)]">
                        {clipProbe.width}×{clipProbe.height} · {clipProbe.durationSeconds != null ? formatDuration(clipProbe.durationSeconds) : 'unknown length'} · {clipProbe.codec ?? 'unknown codec'} · {formatBytes(clipProbe.fileSizeBytes)} · {clipProbe.fps != null ? `${clipProbe.fps} fps` : 'fps unknown'}
                      </p>
                    ) : (
                      <p className="text-xs text-[var(--color-text-muted)]">Source resolution, duration, codec, file size and measured frame rate. Frame rate is shown only when it can be measured — otherwise “unknown”.</p>
                    )}
                    {probeNote ? <p className="text-xs text-amber-200">{probeNote}</p> : null}
                    {selectedSegment.nested ? (
                      <p className="text-xs text-[var(--color-text-muted)]">This piece is a nested sequence ({selectedSegment.nested.segments.length} piece{selectedSegment.nested.segments.length === 1 ? '' : 's'} inside). Double-click it on the timeline, or use “Edit nested”.</p>
                    ) : null}
                  </div>
                </div>
              ) : (
                <p className="text-sm text-[var(--color-text-muted)]">
                  Tap a video piece on the timeline to edit it — split, speed, volume, rotate,
                  flip, duplicate or delete it.
                </p>
                )}
                {/* Round 5 — import from link (item 58). */}
                <div className="mt-4 space-y-2 rounded-xl border border-ink-border bg-ink-panel2 p-3">
                  <span className="text-xs font-medium text-white">Import from link</span>
                  <div className="flex flex-wrap gap-2">
                    <input type="url" value={linkUrl} onChange={(e) => setLinkUrl(e.target.value)}
                      placeholder="https://example.com/video.mp4" aria-label="Direct MP4 link"
                      className="min-w-0 flex-1 field" />
                    <button type="button" onClick={() => void importFromLink()} disabled={linkBusy || !linkUrl.trim()} className="rounded-xl bg-brand px-4 py-2.5 text-sm font-medium text-white disabled:opacity-40">
                      {linkBusy ? 'Fetching…' : 'Import'}
                    </button>
                  </div>
                  {linkNote ? <p className="text-xs text-[var(--color-text-muted)]">{linkNote}</p> : null}
                  <p className="text-xs text-[var(--color-text-muted)]">Direct MP4 links only, and only when the server allows cross-origin downloads (CORS). No YouTube / TikTok / Instagram links — those are the Clipper worker's job.</p>
                </div>
                {/* Round 5 — project file, sharing, versions, starters (items 26–30). */}
                <div className="mt-4 space-y-3 rounded-xl border border-ink-border bg-ink-panel2 p-3">
                  <span className="text-xs font-medium text-white">Project file & sharing</span>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" onClick={downloadProject} className="btn-ghost"><Download className="h-4 w-4" /> Download project file</button>
                    <button type="button" onClick={() => projectImportRef.current?.click()} className="btn-ghost"><Upload className="h-4 w-4" /> Import project file</button>
                    <button type="button" onClick={() => void shareProject()} className="btn-ghost"><Copy className="h-4 w-4" /> Share (copy summary)</button>
                  </div>
                  <p className="text-xs text-[var(--color-text-muted)]">Sharing is file-based: download the .json project file and send it — the recipient imports it and re-selects the source video. There is no server, so nothing is uploaded.</p>
                  <div className="flex flex-wrap items-center gap-2">
                    <button type="button"
                      onClick={() => {
                        const next = !versionsOpen
                        setVersionsOpen(next)
                        if (next && projectId) setProjectVersions(listProjectVersions(projectId))
                      }}
                      aria-pressed={versionsOpen} className="btn-ghost">
                      Version history ({projectVersions.length})
                    </button>
                    {autosaveAt ? <span className="text-xs text-[var(--color-text-muted)]">Last autosave {formatProjectTimestamp(autosaveAt)}</span> : null}
                  </div>
                  {versionsOpen ? (
                    projectVersions.length === 0 ? (
                      <p className="text-xs text-[var(--color-text-muted)]">No versions yet — autosave keeps a snapshot a few seconds after each change.</p>
                    ) : (
                      <ul className="space-y-1">
                        {projectVersions.map((v) => (
                          <li key={v.id} className="flex items-center gap-2 text-xs text-[var(--color-text-muted)]">
                            <span className="min-w-0 flex-1 truncate text-white">{v.label ?? 'Version'} · {formatProjectTimestamp(v.savedAt)}</span>
                            <button type="button" onClick={() => restoreVersion(v.id)} className="shrink-0 text-brand-light hover:text-white">Restore</button>
                          </li>
                        ))}
                      </ul>
                    )
                  ) : null}
                  <div>
                    <span className="text-xs text-[var(--color-text-muted)]">New from starter</span>
                    <span className="mt-2 flex flex-wrap gap-1" role="group" aria-label="Project starter">
                      {PROJECT_STARTERS.map((s) => (
                        <button key={s.id} type="button" onClick={() => newFromStarter(s.id)} title={s.blurb}
                          className="rounded-lg border border-ink-border bg-ink-panel px-3 py-1.5 text-xs font-semibold text-white hover:border-brand/60">
                          {s.label}
                        </button>
                      ))}
                    </span>
                    <p className="mt-1 text-xs text-[var(--color-text-muted)]">Starts a fresh edit from the starter (intro / outro / vlog / promo) on the same video.</p>
                  </div>
                </div>
                {/* Round 4 — whole-video tools (items 18, 19, 20, 28, 65). */}
                <div className="mt-4 space-y-4">
                  <div className="space-y-2 rounded-xl border border-ink-border bg-ink-panel2 p-3">
                    <span className="text-xs font-medium text-white">Split scene</span>
                    <p className="text-xs text-[var(--color-text-muted)]">
                      Detects shot changes in the source video and offers the split points for
                      review — nothing splits until you confirm.
                    </p>
                    <button
                      type="button"
                      onClick={() => void detectScenes()}
                      disabled={sceneBusy}
                      className="btn-ghost disabled:opacity-40"
                    >
                      {sceneBusy ? 'Watching…' : 'Detect scene changes'}
                    </button>
                    {sceneNote ? (
                      <p className="text-xs text-[var(--color-text-muted)]">{sceneNote}</p>
                    ) : null}
                    {sceneCandidates && sceneCandidates.length > 0 ? (
                      <div className="space-y-2">
                        <div className="flex flex-wrap gap-1">
                          {sceneCandidates.map((t, i) => (
                            <button
                              key={i}
                              type="button"
                              onClick={() => seekTo(t)}
                              title="Jump to this scene change"
                              className="rounded-lg border border-ink-border px-2 py-1 text-xs text-white tabular-nums hover:border-brand/60"
                            >
                              {formatDuration(t)}
                            </button>
                          ))}
                        </div>
                        <button type="button" onClick={applySceneCuts} className="btn-ghost">
                          <Scissors className="h-4 w-4" /> Split at these scene changes
                        </button>
                      </div>
                    ) : null}
                  </div>
                  <div className="space-y-2 rounded-xl border border-ink-border bg-ink-panel2 p-3">
                    <span className="text-xs font-medium text-white">Remove silences</span>
                    <p className="text-xs text-[var(--color-text-muted)]">
                      Finds stretches of 0.5 s or more with no sound and offers to cut them out.
                    </p>
                    <button
                      type="button"
                      onClick={() => void findSilencesForVideo()}
                      disabled={silenceBusy}
                      className="btn-ghost disabled:opacity-40"
                    >
                      {silenceBusy ? 'Listening…' : 'Find silences'}
                    </button>
                    {silenceNote ? (
                      <p className="text-xs text-[var(--color-text-muted)]">{silenceNote}</p>
                    ) : null}
                    {silenceRegions && silenceRegions.length > 0 ? (
                      <div className="space-y-2">
                        <ul className="space-y-1">
                          {silenceRegions.map((r, i) => (
                            <li
                              key={i}
                              className="flex items-center gap-2 text-xs text-white tabular-nums"
                            >
                              <button
                                type="button"
                                onClick={() => seekTo(r.start)}
                                title="Jump to this silence"
                                className="hover:text-brand-light"
                              >
                                {formatDuration(r.start)} – {formatDuration(r.end)}
                              </button>
                            </li>
                          ))}
                        </ul>
                        <button type="button" onClick={cutSilences} className="btn-ghost">
                          <Scissors className="h-4 w-4" /> Cut these silences out
                        </button>
                      </div>
                    ) : null}
                  </div>
                  <div className="space-y-2 rounded-xl border border-ink-border bg-ink-panel2 p-3">
                    <span className="text-xs font-medium text-white">Split-screen</span>
                    <p className="text-xs text-[var(--color-text-muted)]">
                      Shows the first two pieces side by side or stacked. Needs exactly 2
                      pieces of equal length.
                    </p>
                    <span className="flex flex-wrap gap-1" role="group" aria-label="Split-screen layout">
                      {(
                        [
                          { id: 'none', label: 'Off' },
                          { id: 'side', label: 'Side by side' },
                          { id: 'top', label: 'Top / bottom' },
                        ] as const
                      ).map((m) => {
                        const available =
                          edit.segments.length === 2 &&
                          Math.abs(
                            segmentTimelineLength(edit.segments[0]) -
                              segmentTimelineLength(edit.segments[1]),
                          ) < 0.05
                        return (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => setSplitScreen(m.id)}
                            disabled={m.id !== 'none' && !available}
                            aria-pressed={(edit.splitScreen ?? 'none') === m.id}
                            title={
                              m.id !== 'none' && !available
                                ? 'Split-screen needs exactly 2 pieces of equal length'
                                : undefined
                            }
                            className={`rounded-lg px-3 py-1.5 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-40 ${
                              (edit.splitScreen ?? 'none') === m.id
                                ? 'bg-brand text-white'
                                : 'border border-ink-border bg-ink-panel2 text-[var(--color-text-muted)]'
                            }`}
                          >
                            {m.label}
                          </button>
                        )
                      })}
                    </span>
                    {edit.segments.length !== 2 ||
                    Math.abs(
                      segmentTimelineLength(edit.segments[0]) -
                        segmentTimelineLength(edit.segments[1]),
                    ) >= 0.05 ? (
                      <p className="text-xs text-amber-200">
                        Split-screen needs exactly 2 pieces of equal length — split or trim the
                        video first.
                      </p>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={copySelectedSegments}
                      disabled={!selectedSegment && multiIds.length === 0}
                      className="btn-ghost disabled:opacity-40"
                    >
                      <Copy className="h-4 w-4" /> Copy piece
                      {multiIds.length > 1 ? 's' : ''}
                    </button>
                    <button
                      type="button"
                      onClick={pasteSegments}
                      disabled={!clipboard}
                      className="btn-ghost disabled:opacity-40"
                    >
                      <Copy className="h-4 w-4" /> Paste after selected
                    </button>
                  </div>
                </div>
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

                {/* Round 4 — sound effects library (item 5): Openverse
                    audio search, no category param (see searchSfx). */}
                <div>
                  <span className="text-xs text-[var(--color-text-muted)]">
                    Sound effects — search free SFX and add one at the playhead
                  </span>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <input
                      type="text"
                      value={sfxQuery}
                      onChange={(e) => setSfxQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void searchSfx()
                      }}
                      placeholder="Search SFX, e.g. whoosh…"
                      aria-label="Search sound effects"
                      className="min-w-0 flex-1 field"
                    />
                    <select
                      value={sfxCategory}
                      onChange={(e) => setSfxCategory(e.target.value)}
                      aria-label="Sound effect category"
                      className="field"
                    >
                      <option value="">All categories</option>
                      {SFX_CATEGORIES.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => void searchSfx()}
                      disabled={!sfxQuery.trim() || sfxSearching}
                      className="shrink-0 rounded-xl bg-brand px-4 py-2.5 text-sm font-medium text-white disabled:opacity-40"
                    >
                      {sfxSearching ? 'Searching…' : 'Search'}
                    </button>
                  </div>
                  {sfxError ? (
                    <p className="mt-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                      {sfxError}
                    </p>
                  ) : null}
                  {sfxResults.length > 0 ? (
                    <ul className="mt-2 space-y-2">
                      {sfxResults.map((item) => (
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
                            {sfxCategory
                              ? ` · ${SFX_CATEGORIES.find((c) => c.id === sfxCategory)?.label ?? sfxCategory}`
                              : ''}
                          </p>
                          <div className="mt-2 flex flex-wrap items-center gap-2">
                            <audio controls preload="none" src={item.audio_url} className="h-8 max-w-full" />
                            <button
                              type="button"
                              onClick={() => void addSfxTrack(item)}
                              disabled={addingSfxId === item.id}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40"
                            >
                              <Plus className="h-3.5 w-3.5" />
                              {addingSfxId === item.id ? 'Adding…' : 'Add as SFX'}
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
                            {/* Round 4 — per-track mute / solo / lock (item 22).
                                Solo is a model field: when any track is solo,
                                the rest are silent in preview and export. */}
                            <div
                              className="mt-2 flex flex-wrap gap-1"
                              role="group"
                              aria-label={`Track controls for ${m.name}`}
                            >
                              <button
                                type="button"
                                onClick={() => toggleMusicMuted(m)}
                                aria-pressed={m.muted ?? false}
                                className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold ${
                                  m.muted
                                    ? 'bg-brand text-white'
                                    : 'border border-ink-border bg-ink-panel2 text-[var(--color-text-muted)]'
                                }`}
                              >
                                {m.muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
                                {m.muted ? 'Muted' : 'Mute'}
                              </button>
                              <button
                                type="button"
                                onClick={() => toggleMusicSolo(m)}
                                aria-pressed={m.solo ?? false}
                                className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                                  m.solo
                                    ? 'bg-brand text-white'
                                    : 'border border-ink-border bg-ink-panel2 text-[var(--color-text-muted)]'
                                }`}
                              >
                                Solo
                              </button>
                              <button
                                type="button"
                                onClick={() => toggleMusicLock(m)}
                                aria-pressed={m.locked ?? false}
                                className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold ${
                                  m.locked
                                    ? 'bg-brand text-white'
                                    : 'border border-ink-border bg-ink-panel2 text-[var(--color-text-muted)]'
                                }`}
                              >
                                {m.locked ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
                                {m.locked ? 'Locked' : 'Lock'}
                              </button>
                            </div>
                            {m.kind === 'sfx' && m.category ? (
                              <p className="mt-1 text-xs text-[var(--color-text-muted)]">
                                SFX category: {m.category} — SFX tracks ride the normal music
                                path, with their own volume and fades.
                              </p>
                            ) : null}
                            <label className="mt-2 flex cursor-pointer items-center gap-2 text-xs text-[var(--color-text-muted)]">
                              <input
                                type="checkbox"
                                checked={m.ducking ?? false}
                                onChange={(e) =>
                                  patchMusicTrack(m.id, { ducking: e.target.checked })
                                }
                                className="accent-[#7C3AED]"
                              />
                              Duck under voiceover — drop this track&apos;s volume while a
                              voiceover or detached-audio track is sounding
                            </label>
                            {/* Round 5 — crossfade (item 16) + SFX pitch/speed (item 16). */}
                            {m.kind !== 'sfx' ? (
                              <label className="mt-2 block">
                                <span className="flex items-center justify-between text-xs text-[var(--color-text-muted)]">
                                  <span>Crossfade into next track</span>
                                  <span className="text-white tabular-nums">{(m.crossfadeSeconds ?? 0).toFixed(1)}s</span>
                                </span>
                                <input type="range" min={0} max={5} step={0.1} value={m.crossfadeSeconds ?? 0}
                                  onChange={(e) => patchMusicTrack(m.id, { crossfadeSeconds: Number(e.target.value) })}
                                  aria-label={`Crossfade for ${m.name}`} className="mt-1 w-full accent-[#7C3AED]" />
                              </label>
                            ) : null}
                            {m.kind === 'sfx' ? (
                              <>
                                <label className="mt-2 block">
                                  <span className="flex items-center justify-between text-xs text-[var(--color-text-muted)]">
                                    <span>SFX speed</span>
                                    <span className="text-white tabular-nums">{(m.sfxRate ?? 1).toFixed(2)}×</span>
                                  </span>
                                  <input type="range" min={0.5} max={2} step={0.05} value={m.sfxRate ?? 1}
                                    onChange={(e) => patchMusicTrack(m.id, { sfxRate: Number(e.target.value) })}
                                    aria-label={`SFX speed for ${m.name}`} className="mt-1 w-full accent-[#7C3AED]" />
                                </label>
                                <label className="mt-2 block">
                                  <span className="flex items-center justify-between text-xs text-[var(--color-text-muted)]">
                                    <span>SFX pitch</span>
                                    <span className="text-white tabular-nums">{m.sfxPitch ?? 0 > 0 ? '+' : ''}{m.sfxPitch ?? 0} semitones</span>
                                  </span>
                                  <input type="range" min={-12} max={12} step={1} value={m.sfxPitch ?? 0}
                                    onChange={(e) => patchMusicTrack(m.id, { sfxPitch: Number(e.target.value) })}
                                    aria-label={`SFX pitch for ${m.name}`} className="mt-1 w-full accent-[#7C3AED]" />
                                </label>
                                <p className="mt-1 text-xs text-[var(--color-text-muted)]">Pitch is folded into the playback rate, so the SFX stays in sync with the timeline.</p>
                              </>
                            ) : null}
                            <label className="mt-2 block">
                              <span className="flex items-center justify-between text-xs text-[var(--color-text-muted)]">
                                <span>Speed</span>
                                <span className="text-white tabular-nums">
                                  {(m.speed ?? 1).toFixed(2)}×
                                </span>
                              </span>
                              <input
                                type="range"
                                min={0.5}
                                max={2}
                                step={0.05}
                                value={m.speed ?? 1}
                                onChange={(e) =>
                                  patchMusicTrack(m.id, { speed: Number(e.target.value) })
                                }
                                aria-label={`Speed for ${m.name}`}
                                className="mt-1 w-full accent-[#7C3AED]"
                              />
                            </label>
                            <label className="mt-2 flex cursor-pointer items-center gap-2 text-xs text-[var(--color-text-muted)]">
                              <input
                                type="checkbox"
                                checked={m.normalize ?? false}
                                onChange={() => toggleNormalize(m)}
                                className="accent-[#7C3AED]"
                              />
                              Normalise loudness
                              {normBusyId === m.id ? ' — measuring…' : ''}
                            </label>
                            <div className="mt-2 space-y-2">
                              <span className="text-xs text-[var(--color-text-muted)]">
                                Volume keyframes
                              </span>
                              <div>
                                <button
                                  type="button"
                                  onClick={() => addVolumeKeyframe(m)}
                                  className="btn-ghost"
                                >
                                  <Plus className="h-4 w-4" /> Add keyframe at playhead
                                </button>
                              </div>
                              {(m.volumeKeyframes ?? []).length === 0 ? (
                                <p className="text-xs text-[var(--color-text-muted)]">
                                  No keyframes yet — the track plays at its volume, with fades.
                                </p>
                              ) : (
                                <ul className="space-y-1">
                                  {(m.volumeKeyframes ?? []).map((kf, i) => (
                                    <li
                                      key={i}
                                      className="flex items-center gap-2 rounded-lg border border-ink-border bg-ink-panel px-3 py-1.5 text-xs text-white"
                                    >
                                      <span className="tabular-nums">
                                        {formatDuration(kf.t)} · {Math.round(kf.volume * 100)}%
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() => deleteVolumeKeyframe(m, i)}
                                        className="ml-auto inline-flex items-center gap-1 text-red-300"
                                      >
                                        <Trash2 className="h-3.5 w-3.5" /> Delete
                                      </button>
                                    </li>
                                  ))}
                                </ul>
                              )}
                            </div>
                            <div className="mt-2 space-y-2">
                              <span className="text-xs text-[var(--color-text-muted)]">Beats</span>
                              <div className="flex flex-wrap gap-2">
                                <button
                                  type="button"
                                  onClick={() => void detectBeatsForTrack(m)}
                                  disabled={beatBusyId === m.id}
                                  className="btn-ghost disabled:opacity-40"
                                >
                                  <AudioLines className="h-4 w-4" />
                                  {beatBusyId === m.id ? 'Detecting…' : 'Detect beats'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => cutOnBeats(m)}
                                  disabled={(m.beats ?? []).length === 0}
                                  className="btn-ghost disabled:opacity-40"
                                >
                                  <Scissors className="h-4 w-4" /> Cut on beats
                                </button>
                                <button
                                  type="button"
                                  onClick={() => snapMusicStartToBeat(m)}
                                  className="btn-ghost"
                                >
                                  Snap start to beat
                                </button>
                              </div>
                              {(m.beats ?? []).length > 0 ? (
                                <p className="text-xs text-[var(--color-text-muted)]">
                                  {m.beats.length} beats detected — they show as green ticks on
                                  the ruler.
                                </p>
                              ) : null}
                              {beatNote ? (
                                <p className="text-xs text-[var(--color-text-muted)]">{beatNote}</p>
                              ) : null}
                            </div>
                            <div className="mt-2 grid grid-cols-2 gap-3">
                              <label className="block">
                                <span className="text-xs text-[var(--color-text-muted)]">
                                  Starts at (seconds)
                                </span>
                                <input
                                  type="number"
                                  min={0}
                                  max={total}
                                  step={0.1}
                                  value={Number(m.start.toFixed(1))}
                                  onChange={(e) =>
                                    patchMusicTrack(m.id, {
                                      start: Math.min(
                                        Math.max(0, Number(e.target.value)),
                                        Math.max(0, total - m.duration),
                                      ),
                                    })
                                  }
                                  className="mt-1 w-full field"
                                />
                              </label>
                              <label className="block">
                                <span className="text-xs text-[var(--color-text-muted)]">
                                  Length (seconds)
                                </span>
                                <input
                                  type="number"
                                  min={0.5}
                                  max={total}
                                  step={0.1}
                                  value={Number(m.duration.toFixed(1))}
                                  onChange={(e) =>
                                    patchMusicTrack(m.id, {
                                      duration: Math.min(
                                        Math.max(0.5, Number(e.target.value)),
                                        Math.max(0.5, total - m.start),
                                      ),
                                    })
                                  }
                                  className="mt-1 w-full field"
                                />
                              </label>
                            </div>
                            {m.kind === 'voiceover' ? (
                              <button
                                type="button"
                                onClick={() => reRecordVoiceover(m)}
                                className="btn-ghost"
                              >
                                <Mic className="h-4 w-4" /> Re-record this voiceover
                              </button>
                            ) : null}
                          </>
                        ) : (
                          <p className="mt-1 text-xs text-[var(--color-text-muted)]">
                            Tap this track to set its fades, ducking, speed, volume keyframes
                            and beats.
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
                {/* Round 4 — preset text cards (item 14). */}
                <div>
                  <span className="text-xs text-[var(--color-text-muted)]">Text cards</span>
                  <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
                    {TEXT_CARDS.map((card) => (
                      <button
                        key={card.id}
                        type="button"
                        onClick={() => {
                          if (!edit) return
                          if (isLocked('text')) {
                            setNotice('The text track is locked — unlock it to add text.')
                            return
                          }
                          const base = textCardToOverlay(card)
                          const start = Math.min(playheadRef.current, Math.max(0, total - 3))
                          const overlay: TextOverlay = {
                            ...base,
                            id: newId(),
                            start,
                            duration: Math.min(
                              3,
                              Math.max(0.5, total - start),
                            ),
                            x: 0.5,
                            y: 0.82,
                            keyframes: [],
                            mask: 'none',
                          }
                          patchEdit((prev) => ({ ...prev, texts: [...prev.texts, overlay] }))
                          setSelection({ kind: 'text', id: overlay.id })
                        }}
                        className="rounded-xl border border-ink-border bg-ink-panel2 p-3 text-left hover:border-brand/60"
                      >
                        <span className="block text-sm font-semibold text-white">{card.label}</span>
                        <span className="mt-0.5 block truncate text-xs text-[var(--color-text-muted)]">
                          {card.text}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
                <div className="rounded-xl border border-ink-border bg-ink-panel2 p-3">
                  <p className="text-xs text-[var(--color-text-muted)]">
                    Auto captions moved to the <span className="font-semibold text-white">Captions</span> tab
                    above — transcribe the video&apos;s speech there and style the captions.
                  </p>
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
                    {/* Round 4 — stroke / shadow / letter-spacing (item 33). */}
                    <ColorSlider
                      label="Stroke width"
                      value={selectedText.strokeWidth ?? 0.08}
                      min={0}
                      max={0.3}
                      step={0.01}
                      display={(selectedText.strokeWidth ?? 0.08).toFixed(2)}
                      onChange={(v) => patchSelectedText({ strokeWidth: v })}
                    />
                    <ColorSlider
                      label="Drop shadow"
                      value={selectedText.shadow ?? 0}
                      min={0}
                      max={1}
                      step={0.05}
                      display={`${Math.round((selectedText.shadow ?? 0) * 100)}%`}
                      onChange={(v) => patchSelectedText({ shadow: v })}
                    />
                    <ColorSlider
                      label="Letter spacing"
                      value={selectedText.letterSpacing ?? 0}
                      min={-0.05}
                      max={0.3}
                      step={0.01}
                      display={`${(selectedText.letterSpacing ?? 0).toFixed(2)}em`}
                      onChange={(v) => patchSelectedText({ letterSpacing: v })}
                    />
                    {/* Round 4 — alignment + line spacing (item 38). */}
                    <div>
                      <span className="text-xs text-[var(--color-text-muted)]">Alignment</span>
                      <span className="mt-2 flex flex-wrap gap-1" role="group" aria-label="Text alignment">
                        {(['left', 'center', 'right'] as const).map((a) => (
                          <button
                            key={a}
                            type="button"
                            onClick={() => patchSelectedText({ align: a })}
                            aria-pressed={(selectedText.align ?? 'center') === a}
                            className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                              (selectedText.align ?? 'center') === a
                                ? 'bg-brand text-white'
                                : 'border border-ink-border bg-ink-panel2 text-[var(--color-text-muted)]'
                            }`}
                          >
                            {a[0].toUpperCase() + a.slice(1)}
                          </button>
                        ))}
                      </span>
                    </div>
                    <ColorSlider
                      label="Line spacing"
                      value={selectedText.lineHeight ?? 1.15}
                      min={0.9}
                      max={2}
                      step={0.05}
                      display={(selectedText.lineHeight ?? 1.15).toFixed(2)}
                      onChange={(v) => patchSelectedText({ lineHeight: v })}
                    />
                    {/* Round 4 — curved text (item 35) + background shapes (item 34). */}
                    <div>
                      <span className="text-xs text-[var(--color-text-muted)]">Curve</span>
                      <span className="mt-2 flex flex-wrap gap-1" role="group" aria-label="Text curve">
                        {(['none', 'arc'] as const).map((c) => (
                          <button
                            key={c}
                            type="button"
                            onClick={() => patchSelectedText({ curve: c })}
                            aria-pressed={(selectedText.curve ?? 'none') === c}
                            className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                              (selectedText.curve ?? 'none') === c
                                ? 'bg-brand text-white'
                                : 'border border-ink-border bg-ink-panel2 text-[var(--color-text-muted)]'
                            }`}
                          >
                            {c === 'none' ? 'Straight' : 'Arc'}
                          </button>
                        ))}
                      </span>
                    </div>
                    <div>
                      <span className="text-xs text-[var(--color-text-muted)]">Background shape</span>
                      <span className="mt-2 flex flex-wrap gap-1" role="group" aria-label="Text background shape">
                        {(['none', 'rounded', 'badge', 'underline'] as const).map((b) => (
                          <button
                            key={b}
                            type="button"
                            onClick={() => patchSelectedText({ bgShape: b })}
                            aria-pressed={(selectedText.bgShape ?? 'none') === b}
                            className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                              (selectedText.bgShape ?? 'none') === b
                                ? 'bg-brand text-white'
                                : 'border border-ink-border bg-ink-panel2 text-[var(--color-text-muted)]'
                            }`}
                          >
                            {b === 'none'
                              ? 'None'
                              : b === 'rounded'
                                ? 'Rounded bar'
                                : b === 'badge'
                                  ? 'Badge'
                                  : 'Underline'}
                          </button>
                        ))}
                      </span>
                    </div>
                    {/* Round 4 — custom font upload (item 39). */}
                    <div className="space-y-2 rounded-xl border border-ink-border bg-ink-panel2 p-3">
                      <span className="text-xs font-medium text-white">Custom font</span>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => customFontInputRef.current?.click()}
                          className="btn-ghost"
                        >
                          <Upload className="h-4 w-4" /> Upload font (.ttf / .otf / .woff)
                        </button>
                        <input
                          ref={customFontInputRef}
                          type="file"
                          accept=".ttf,.otf,.woff,.woff2"
                          className="hidden"
                          onChange={(e) => {
                            void uploadCustomFont(e.target.files?.[0])
                            e.target.value = ''
                          }}
                        />
                      </div>
                      {selectedText.customFontFamily ? (
                        <p className="text-xs text-[var(--color-text-muted)]">
                          Using uploaded font: {selectedText.customFontFamily}
                        </p>
                      ) : null}
                      {customFontNote ? (
                        <p className="text-xs text-[var(--color-text-muted)]">{customFontNote}</p>
                      ) : null}
                    </div>
                    {/* Round 4 — text-to-speech (item 10). */}
                    <div className="space-y-2 rounded-xl border border-ink-border bg-ink-panel2 p-3">
                      <span className="text-xs font-medium text-white">Text-to-speech</span>
                      <div className="flex flex-wrap gap-2">
                        <select
                          value={ttsVoice}
                          onChange={(e) => setTtsVoice(e.target.value)}
                          disabled={!ttsVoices || ttsVoices.length === 0}
                          aria-label="Speech voice"
                          className="field min-w-0 flex-1"
                        >
                          {(ttsVoices ?? []).map((v) => (
                            <option key={v} value={v}>
                              {v}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() => void generateTtsForText()}
                          disabled={ttsBusy || ttsNotConfigured || !ttsVoice}
                          className="rounded-xl bg-brand px-4 py-2.5 text-sm font-medium text-white disabled:opacity-40"
                        >
                          {ttsBusy ? 'Generating…' : 'Generate speech'}
                        </button>
                      </div>
                      {(ttsVoices ?? []).length > 0 ? (
                        <div className="flex flex-wrap gap-1">
                          {ttsVoices!.map((v) => (
                            <button
                              key={v}
                              type="button"
                              onClick={() => void previewTtsVoice(v)}
                              disabled={ttsPreviewBusy != null || ttsNotConfigured}
                              title={ttsNotConfigured ? 'Voice preview needs the Gemini key' : `Preview voice ${v}`}
                              className="inline-flex items-center gap-1 rounded-lg border border-ink-border bg-ink-panel px-2 py-1 text-xs text-white disabled:opacity-40"
                            >
                              <Play className="h-3.5 w-3.5" /> {ttsPreviewBusy === v ? 'Playing…' : v}
                            </button>
                          ))}
                        </div>
                      ) : null}
                      {ttsPreviewNote ? <p className="text-xs text-[var(--color-text-muted)]">{ttsPreviewNote}</p> : null}
                      {ttsNotConfigured ? (
                        <p className="text-xs text-amber-200">
                          Text-to-speech needs the Gemini key — add it in the server settings
                          and try again.
                        </p>
                      ) : ttsVoices !== null && ttsVoices.length === 0 ? (
                        <p className="text-xs text-amber-200">
                          The voice list could not be loaded from the server — check the
                          connection and try again.
                        </p>
                      ) : null}
                      {selectedText.ttsVoice ? (
                        <p className="text-xs text-[var(--color-text-muted)]">
                          Speech for this text: voice “{selectedText.ttsVoice}”
                          {selectedText.ttsAudioId
                            ? ' — added as a voiceover track'
                            : ''}
                          .
                        </p>
                      ) : null}
                      {ttsNote ? (
                        <p className="text-xs text-[var(--color-text-muted)]">{ttsNote}</p>
                      ) : null}
                    </div>
                    {/* Round 5 — text effects (items 9, 33): neon / long shadow / gradient fill / 3D. */}
                    <div className="space-y-2 rounded-xl border border-ink-border bg-ink-panel2 p-3">
                      <span className="text-xs font-medium text-white">Text effect</span>
                      <span className="flex flex-wrap gap-1" role="group" aria-label="Text effect">
                        {TEXT_EFFECTS.map((e) => (
                          <button
                            key={e.id}
                            type="button"
                            onClick={() => patchSelectedText({ textEffect: e.id })}
                            aria-pressed={(selectedText.textEffect ?? 'none') === e.id}
                            className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                              (selectedText.textEffect ?? 'none') === e.id
                                ? 'bg-brand text-white'
                                : 'border border-ink-border bg-ink-panel2 text-[var(--color-text-muted)]'
                            }`}
                          >
                            {e.label}
                          </button>
                        ))}
                      </span>
                      {selectedText.textEffect === '3d' ? (
                        <ColorSlider
                          label="Extrusion depth"
                          value={selectedText.extrudeDepth ?? 4}
                          min={0}
                          max={24}
                          step={1}
                          display={`${selectedText.extrudeDepth ?? 4}px`}
                          onChange={(v) => patchSelectedText({ extrudeDepth: v })}
                        />
                      ) : null}
                      {selectedText.style === 'outline' || selectedText.textEffect === 'gradient-fill' ? (
                        <div className="flex flex-wrap items-center gap-3">
                          <label className="flex items-center gap-2 text-xs text-[var(--color-text-muted)]">
                            Outline / gradient from
                            <input type="color" value={selectedText.outlineGradient?.from ?? '#ffffff'}
                              onChange={(e) => patchSelectedText({ outlineGradient: { from: e.target.value, to: selectedText.outlineGradient?.to ?? '#ffffff' } })}
                              aria-label="Outline gradient from colour" className="h-8 w-10 cursor-pointer rounded border border-ink-border bg-transparent" />
                          </label>
                          <label className="flex items-center gap-2 text-xs text-[var(--color-text-muted)]">
                            to
                            <input type="color" value={selectedText.outlineGradient?.to ?? '#ffffff'}
                              onChange={(e) => patchSelectedText({ outlineGradient: { from: selectedText.outlineGradient?.from ?? '#ffffff', to: e.target.value } })}
                              aria-label="Outline gradient to colour" className="h-8 w-10 cursor-pointer rounded border border-ink-border bg-transparent" />
                          </label>
                        </div>
                      ) : null}
                      <p className="text-xs text-[var(--color-text-muted)]">The preview mirrors the export: neon glows, the long shadow steps and the 3D stack render the same way. The gradient fill uses both colours; an outline stroke uses the first colour in the preview and the full gradient in the export.</p>
                    </div>
                    <div className="space-y-2 rounded-xl border border-ink-border bg-ink-panel2 p-3">
                      <span className="text-xs font-medium text-white">Motion tracking</span>
                      <p className="text-xs text-[var(--color-text-muted)]">
                        Attach this overlay to a moving point: turn on picking, then click the
                        point on the preview. Keyframes are pre-computed on a downscaled proxy.
                      </p>
                      <button
                        type="button"
                        onClick={() => setTrackPickMode((v) => !v)}
                        disabled={trackingBusy}
                        aria-pressed={trackPickMode}
                        className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-medium text-white disabled:opacity-40 ${
                          trackPickMode ? 'bg-brand' : 'border border-ink-border bg-ink-panel2'
                        }`}
                      >
                        <Crosshair className="h-4 w-4" />
                        {trackingBusy ? 'Tracking…' : trackPickMode ? 'Click a point on the preview…' : 'Track motion'}
                      </button>
                      <p className="text-xs text-[var(--color-text-muted)]">{TRACKING_HONEST_NOTE}</p>
                      {trackingNote ? <p className="text-xs text-[var(--color-text-muted)]">{trackingNote}</p> : null}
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
                {/* Round 4 — sticker library browser (item 48). */}
                <div>
                  <span className="text-xs text-[var(--color-text-muted)]">Sticker library</span>
                  <span className="mt-2 flex flex-wrap gap-1" role="group" aria-label="Sticker category">
                    {STICKER_LIBRARY.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() =>
                          setStickerCategory(
                            c.id as 'emoji' | 'shapes' | 'arrows' | 'badges',
                          )
                        }
                        aria-pressed={stickerCategory === c.id}
                        className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                          stickerCategory === c.id
                            ? 'bg-brand text-white'
                            : 'border border-ink-border bg-ink-panel2 text-[var(--color-text-muted)]'
                        }`}
                      >
                        {c.label}
                      </button>
                    ))}
                  </span>
                  <div className="mt-2 grid grid-cols-6 gap-2 sm:grid-cols-12">
                    {(STICKER_LIBRARY.find((c) => c.id === stickerCategory)?.glyphs ?? []).map(
                      (g) => (
                        <button
                          key={g}
                          type="button"
                          onClick={() => addSticker(g)}
                          aria-label={`Add sticker ${g}`}
                          className="flex h-12 items-center justify-center rounded-xl border border-ink-border bg-ink-panel2 text-2xl hover:border-brand/60"
                        >
                          {g}
                        </button>
                      ),
                    )}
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
                    {/* Round 4 — animated stickers (item 50). */}
                    <div>
                      <span className="text-xs text-[var(--color-text-muted)]">Animation</span>
                      <span className="mt-2 flex flex-wrap gap-1" role="group" aria-label="Sticker animation">
                        {STICKER_ANIMATIONS.map((a) => (
                          <button
                            key={a.id}
                            type="button"
                            onClick={() => patchSelectedSticker({ animation: a.id })}
                            aria-pressed={(selectedSticker.animation ?? 'none') === a.id}
                            className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                              (selectedSticker.animation ?? 'none') === a.id
                                ? 'bg-brand text-white'
                                : 'border border-ink-border bg-ink-panel2 text-[var(--color-text-muted)]'
                            }`}
                          >
                            {a.label}
                          </button>
                        ))}
                      </span>
                    </div>
                    {/* Round 5 — sticker follows text (item 34) + motion tracking (item 1). */}
                    <div className="space-y-2 rounded-xl border border-ink-border bg-ink-panel2 p-3">
                      <span className="text-xs font-medium text-white">Follow text</span>
                      <select
                        value={selectedSticker.followTextId ?? ''}
                        onChange={(e) => patchSelectedSticker({ followTextId: e.target.value || null })}
                        aria-label="Sticker follows text overlay"
                        className="field w-full"
                      >
                        <option value="">Don&apos;t follow any text</option>
                        {edit.texts.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.text.length > 40 ? `${t.text.slice(0, 40)}…` : t.text}
                          </option>
                        ))}
                      </select>
                      <p className="text-xs text-[var(--color-text-muted)]">The sticker rides on the chosen text overlay&apos;s position in preview and export.</p>
                    </div>
                    <div className="space-y-2 rounded-xl border border-ink-border bg-ink-panel2 p-3">
                      <span className="text-xs font-medium text-white">Motion tracking</span>
                      <p className="text-xs text-[var(--color-text-muted)]">
                        Attach this overlay to a moving point: turn on picking, then click the
                        point on the preview. Keyframes are pre-computed on a downscaled proxy.
                      </p>
                      <button
                        type="button"
                        onClick={() => setTrackPickMode((v) => !v)}
                        disabled={trackingBusy}
                        aria-pressed={trackPickMode}
                        className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-medium text-white disabled:opacity-40 ${
                          trackPickMode ? 'bg-brand' : 'border border-ink-border bg-ink-panel2'
                        }`}
                      >
                        <Crosshair className="h-4 w-4" />
                        {trackingBusy ? 'Tracking…' : trackPickMode ? 'Click a point on the preview…' : 'Track motion'}
                      </button>
                      <p className="text-xs text-[var(--color-text-muted)]">{TRACKING_HONEST_NOTE}</p>
                      {trackingNote ? <p className="text-xs text-[var(--color-text-muted)]">{trackingNote}</p> : null}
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
                {/* Round 4 — shape overlays (item 49). */}
                <div className="space-y-3 rounded-xl border border-ink-border bg-ink-panel2 p-3">
                  <span className="flex items-center gap-2 text-xs font-medium text-white">
                    <Shapes className="h-4 w-4" /> Shapes
                  </span>
                  <div className="flex flex-wrap gap-1" role="group" aria-label="Add shape">
                    {(['rect', 'circle', 'line', 'arrow'] as const).map((k) => (
                      <button
                        key={k}
                        type="button"
                        onClick={() => addShape(k)}
                        className="rounded-lg border border-ink-border bg-ink-panel px-3 py-1.5 text-xs font-semibold text-white hover:border-brand/60"
                      >
                        {k === 'rect'
                          ? 'Rectangle'
                          : k === 'circle'
                            ? 'Circle'
                            : k === 'line'
                              ? 'Line'
                              : 'Arrow'}
                      </button>
                    ))}
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    <label className="flex items-center gap-2 text-xs text-[var(--color-text-muted)]">
                      Fill
                      <input
                        type="color"
                        value={shapeFill}
                        onChange={(e) => setShapeFill(e.target.value)}
                        aria-label="New shape fill colour"
                        className="h-8 w-10 cursor-pointer rounded border border-ink-border bg-transparent"
                      />
                    </label>
                    <label className="flex items-center gap-2 text-xs text-[var(--color-text-muted)]">
                      Stroke
                      <input
                        type="color"
                        value={shapeStroke}
                        onChange={(e) => setShapeStroke(e.target.value)}
                        aria-label="New shape stroke colour"
                        className="h-8 w-10 cursor-pointer rounded border border-ink-border bg-transparent"
                      />
                    </label>
                    <span className="min-w-44 flex-1">
                      <ColorSlider
                        label="Opacity"
                        value={shapeOpacity}
                        min={0.1}
                        max={1}
                        step={0.05}
                        display={`${Math.round(shapeOpacity * 100)}%`}
                        onChange={setShapeOpacity}
                      />
                    </span>
                  </div>
                  <p className="text-xs text-[var(--color-text-muted)]">
                    Fill, stroke and opacity above are the defaults for the next shape you add.
                  </p>
                  {selectedShape ? (
                    <div className="space-y-3 border-t border-ink-border pt-3">
                      <span className="text-xs font-medium text-white">
                        Selected shape — {selectedShape.kind}
                      </span>
                      <div className="flex flex-wrap items-center gap-3">
                        <label className="flex items-center gap-2 text-xs text-[var(--color-text-muted)]">
                          Fill
                          <input
                            type="color"
                            value={selectedShape.fill}
                            onChange={(e) => patchSelectedShape({ fill: e.target.value })}
                            aria-label="Shape fill colour"
                            className="h-8 w-10 cursor-pointer rounded border border-ink-border bg-transparent"
                          />
                        </label>
                        <label className="flex items-center gap-2 text-xs text-[var(--color-text-muted)]">
                          Stroke
                          <input
                            type="color"
                            value={selectedShape.stroke}
                            onChange={(e) => patchSelectedShape({ stroke: e.target.value })}
                            aria-label="Shape stroke colour"
                            className="h-8 w-10 cursor-pointer rounded border border-ink-border bg-transparent"
                          />
                        </label>
                      </div>
                      <ColorSlider
                        label="Stroke width"
                        value={selectedShape.strokeWidth}
                        min={0}
                        max={10}
                        step={1}
                        display={`${selectedShape.strokeWidth}px`}
                        onChange={(v) => patchSelectedShape({ strokeWidth: v })}
                      />
                      <ColorSlider
                        label="Opacity"
                        value={selectedShape.opacity ?? 1}
                        min={0.1}
                        max={1}
                        step={0.05}
                        display={`${Math.round((selectedShape.opacity ?? 1) * 100)}%`}
                        onChange={(v) => patchSelectedShape({ opacity: v })}
                      />
                      <div>
                        <span className="text-xs text-[var(--color-text-muted)]">Blend</span>
                        <span className="mt-2 flex flex-wrap gap-1" role="group" aria-label="Shape blend mode">
                          {BLEND_MODES.map((b) => (
                            <button
                              key={b.id}
                              type="button"
                              onClick={() => patchSelectedShape({ blend: b.id })}
                              aria-pressed={selectedShape.blend === b.id}
                              className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                                selectedShape.blend === b.id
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
                        value={selectedShape.mask ?? 'none'}
                        onChange={(mask) => patchSelectedShape({ mask })}
                      />
                      <button
                        type="button"
                        onClick={deleteSelectedOverlay}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/50 bg-red-500/10 px-3 py-1.5 text-xs font-medium text-red-300"
                      >
                        <Trash2 className="h-3.5 w-3.5" /> Delete shape
                      </button>
                      <p className="text-xs text-[var(--color-text-muted)]">
                        Drag the shape on the preview to move it, or drag its block on the
                        timeline to shift it.
                      </p>
                    </div>
                  ) : (
                    <p className="text-xs text-[var(--color-text-muted)]">
                      Tap a shape on the preview or timeline to change it.
                    </p>
                  )}
                </div>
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
                        <>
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
                          <label className="mt-2 block">
                            <span className="flex items-center justify-between text-xs text-[var(--color-text-muted)]">
                              <span>Spill suppression</span>
                              <span className="text-white tabular-nums">
                                {(selectedPipAny.chroma?.spill ?? 0).toFixed(2)}
                              </span>
                            </span>
                            <input
                              type="range"
                              min={0}
                              max={1}
                              step={0.05}
                              value={selectedPipAny.chroma?.spill ?? 0}
                              onChange={(e) =>
                                patchSelectedPip({
                                  chroma: {
                                    ...(selectedPipAny.chroma ?? DEFAULT_CHROMA_KEY),
                                    spill: Number(e.target.value),
                                  },
                                })
                              }
                              aria-label="Chroma key spill suppression"
                              className="mt-1 w-full accent-[#7C3AED]"
                            />
                          </label>
                          <label className="mt-2 block">
                            <span className="flex items-center justify-between text-xs text-[var(--color-text-muted)]">
                              <span>Edge feather</span>
                              <span className="text-white tabular-nums">
                                {(selectedPipAny.chroma?.feather ?? 0.15).toFixed(2)}
                              </span>
                            </span>
                            <input
                              type="range"
                              min={0.01}
                              max={1}
                              step={0.05}
                              value={selectedPipAny.chroma?.feather ?? 0.15}
                              onChange={(e) =>
                                patchSelectedPip({
                                  chroma: {
                                    ...(selectedPipAny.chroma ?? DEFAULT_CHROMA_KEY),
                                    feather: Number(e.target.value),
                                  },
                                })
                              }
                              aria-label="Chroma key edge feather"
                              className="mt-1 w-full accent-[#7C3AED]"
                            />
                          </label>
                        </>
                      ) : (
                        <p className="mt-1 text-xs text-[var(--color-text-muted)]">
                          Removes a solid-colour background from this overlay video.
                        </p>
                      )}
                    </div>
                    {/* Round 5 — PIP presets + border/shadow (item 55). */}
                    <div className="space-y-2 rounded-xl border border-ink-border bg-ink-panel2 p-3">
                      <span className="text-xs font-medium text-white">PIP preset</span>
                      <span className="flex flex-wrap gap-1" role="group" aria-label="PIP preset">
                        {PIP_PRESETS.map((p) => (
                          <button key={p.id} type="button" onClick={() => patchSelectedPip(applyPipPreset(selectedPipAny, p.id))}
                            className="rounded-lg border border-ink-border bg-ink-panel px-3 py-1.5 text-xs font-semibold text-white hover:border-brand/60">
                            {p.label}
                          </button>
                        ))}
                      </span>
                      <ColorSlider label="Border width" value={selectedPipAny.borderWidth ?? 0} min={0} max={12} step={1}
                        display={`${selectedPipAny.borderWidth ?? 0}px`} onChange={(v) => patchSelectedPip({ borderWidth: v })} />
                      <label className="flex items-center gap-2 text-xs text-[var(--color-text-muted)]">
                        Border colour
                        <input type="color" value={selectedPipAny.borderColor ?? '#ffffff'}
                          onChange={(e) => patchSelectedPip({ borderColor: e.target.value })}
                          aria-label="PIP border colour" className="h-8 w-10 cursor-pointer rounded border border-ink-border bg-transparent" />
                      </label>
                      <ColorSlider label="Shadow" value={selectedPipAny.shadow ?? 0} min={0} max={1} step={0.05}
                        display={`${Math.round((selectedPipAny.shadow ?? 0) * 100)}%`} onChange={(v) => patchSelectedPip({ shadow: v })} />
                    </div>
                    {/* Round 5 — multi-cam (item 12). */}
                    <div className="space-y-2 rounded-xl border border-ink-border bg-ink-panel2 p-3">
                      <span className="text-xs font-medium text-white">Multi-cam</span>
                      <p className="text-xs text-[var(--color-text-muted)]">
                        Angle A is the main source{project?.fileName ? ` (${project.fileName})` : ''}; angle B is a second camera file of the same timeline.
                      </p>
                      <div className="flex flex-wrap items-center gap-2">
                        <button type="button" onClick={() => camInputRef.current?.click()} className="btn-ghost">
                          <Upload className="h-4 w-4" /> {edit.camAngles?.bFileId ? 'Change angle B file' : 'Add angle B file'}
                        </button>
                        {edit.camAngles?.bFileId ? (
                          <button type="button" onClick={() => { const id = edit.camAngles?.bFileId; if (id) { setCamFiles((prev) => { const n = new Map(prev); n.delete(id); return n }); setCamUrls((prev) => { const n = new Map(prev); n.delete(id); return n }) } patchEdit((prev) => ({ ...prev, camAngles: { ...(prev.camAngles ?? { switches: [] }), bFileId: undefined } })) }} className="text-xs text-red-300">Remove B</button>
                        ) : null}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button type="button" onClick={() => switchAngle('a')} className="btn-ghost">Switch to A at playhead</button>
                        <button type="button" onClick={() => switchAngle('b')} disabled={!edit.camAngles?.bFileId} className="btn-ghost disabled:opacity-40">Switch to B at playhead</button>
                        <span className="text-xs text-[var(--color-text-muted)]">Current angle at playhead: {camAngleAt(edit, playhead).toUpperCase()}</span>
                      </div>
                      <p className="text-xs text-[var(--color-text-muted)]">Audio always comes from angle A, in preview and export.</p>
                    </div>
                    {/* Round 5 — motion tracking (item 1): PIP overlays carry
                      position keyframes, so they track like text/stickers —
                      the tracked point becomes the centre of the frame. */}
                    <div className="space-y-2 rounded-xl border border-ink-border bg-ink-panel2 p-3">
                      <span className="text-xs font-medium text-white">Motion tracking</span>
                      <p className="text-xs text-[var(--color-text-muted)]">
                        Attach this overlay to a moving point: turn on picking, then click the
                        point on the preview. The frame follows the point with its centre.
                        Keyframes are pre-computed on a downscaled proxy.
                      </p>
                      <button
                        type="button"
                        onClick={() => setTrackPickMode((v) => !v)}
                        disabled={trackingBusy}
                        aria-pressed={trackPickMode}
                        className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-medium text-white disabled:opacity-40 ${
                          trackPickMode ? 'bg-brand' : 'border border-ink-border bg-ink-panel2'
                        }`}
                      >
                        <Crosshair className="h-4 w-4" />
                        {trackingBusy ? 'Tracking…' : trackPickMode ? 'Click a point on the preview…' : 'Track motion'}
                      </button>
                      <p className="text-xs text-[var(--color-text-muted)]">{TRACKING_HONEST_NOTE}</p>
                      {trackingNote ? <p className="text-xs text-[var(--color-text-muted)]">{trackingNote}</p> : null}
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
                  <p className="text-sm text-[var(--color-text-muted)]">
                    Filters moved to the <span className="font-semibold text-white">Filters</span> tab
                    above — this tab is motion and picture effects for the selected piece.
                  </p>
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
                  {/* Round 4 — effect intensity (item 26): 0 = no effect. */}
                  <ColorSlider
                    label="Effect intensity"
                    value={selectedSegment.effectIntensity ?? 1}
                    min={0}
                    max={1}
                    step={0.05}
                    display={`${Math.round((selectedSegment.effectIntensity ?? 1) * 100)}%`}
                    onChange={(v) => patchSelectedSegment({ effectIntensity: v })}
                  />
                  {/* Round 4 — Ken Burns pan-and-zoom (item 29). */}
                  <div>
                    <span className="text-xs text-[var(--color-text-muted)]">Ken Burns</span>
                    <span className="mt-2 flex flex-wrap gap-1" role="group" aria-label="Ken Burns">
                      {(
                        [
                          { id: 'none', label: 'Off' },
                          { id: 'in', label: 'Zoom in' },
                          { id: 'out', label: 'Zoom out' },
                        ] as const
                      ).map((k) => (
                        <button
                          key={k.id}
                          type="button"
                          onClick={() => patchSelectedSegment({ kenBurns: k.id })}
                          aria-pressed={(selectedSegment.kenBurns ?? 'none') === k.id}
                          className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                            (selectedSegment.kenBurns ?? 'none') === k.id
                              ? 'bg-brand text-white'
                              : 'border border-ink-border bg-ink-panel2 text-[var(--color-text-muted)]'
                          }`}
                        >
                          {k.label}
                        </button>
                      ))}
                    </span>
                    <p className="mt-1 text-xs text-[var(--color-text-muted)]">
                      A slow zoom with a gentle pan across the piece — it composes with the
                      motion effect above.
                    </p>
                  </div>
                  {/* Round 4 — vignette + film grain (item 30). */}
                  <ColorSlider
                    label="Vignette"
                    value={selectedSegment.vignette ?? 0}
                    min={0}
                    max={1}
                    step={0.05}
                    display={`${Math.round((selectedSegment.vignette ?? 0) * 100)}%`}
                    onChange={(v) => patchSelectedSegment({ vignette: v })}
                  />
                  <ColorSlider
                    label="Film grain"
                    value={selectedSegment.grain ?? 0}
                    min={0}
                    max={1}
                    step={0.05}
                    display={`${Math.round((selectedSegment.grain ?? 0) * 100)}%`}
                    onChange={(v) => patchSelectedSegment({ grain: v })}
                  />
                  <p className="text-xs text-[var(--color-text-muted)]">
                    The motion effect, Ken Burns, vignette and grain apply to the selected video
                    piece only, and show live in the preview.
                  </p>
                </div>
              ) : (
                <p className="text-sm text-[var(--color-text-muted)]">
                  Tap a video piece on the timeline first, then pick a motion effect for it.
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
                {/* Round 4 — auto reframe (item 12, limited browser form):
                    centre-crop first, face detection as the stretch. The
                    crop window is stored on each piece, so preview and
                    export share the same crop path. */}
                <div className="space-y-2 rounded-xl border border-ink-border bg-ink-panel2 p-3">
                  <span className="text-xs font-medium text-white">Auto reframe</span>
                  <span className="flex flex-wrap gap-1" role="group" aria-label="Auto reframe mode">
                    {(
                      [
                        { id: 'off', label: 'Off' },
                        { id: 'center', label: 'Centre' },
                        { id: 'face', label: 'Face-aware' },
                      ] as const
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => void applyReframe(m.id)}
                        disabled={reframeBusy}
                        aria-pressed={(edit.reframeMode ?? 'off') === m.id}
                        title={
                          m.id !== 'off' && edit.ratio === 'original'
                            ? 'Auto reframe needs a target ratio — pick 9:16, 1:1 or another ratio first'
                            : undefined
                        }
                        className={`rounded-lg px-3 py-1.5 text-xs font-semibold disabled:opacity-40 ${
                          (edit.reframeMode ?? 'off') === m.id
                            ? 'bg-brand text-white'
                            : 'border border-ink-border bg-ink-panel2 text-[var(--color-text-muted)]'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </span>
                  {reframeBusy ? (
                    <p className="text-xs text-[var(--color-text-muted)]">Detecting faces…</p>
                  ) : null}
                  {reframeNote ? (
                    <p className="text-xs text-[var(--color-text-muted)]">{reframeNote}</p>
                  ) : (
                    <p className="text-xs text-[var(--color-text-muted)]">
                      Reframes every piece for the chosen ratio. Centre keeps the middle of the
                      frame; face-aware centres on the largest face it finds and falls back to
                      centre where there is none.
                    </p>
                  )}
                </div>
                {/* Round 5 — per-face reframe (item 10) + safe-area presets (item 56). */}
                <div className="space-y-2 rounded-xl border border-ink-border bg-ink-panel2 p-3">
                  <span className="text-xs font-medium text-white">Reframe with face tracking</span>
                  <div className="flex flex-wrap items-center gap-2">
                    <button type="button" onClick={() => void runFacePan()} disabled={!selectedSegment || facePanBusy} className="btn-ghost disabled:opacity-40">
                      {facePanBusy ? 'Scanning…' : 'Reframe selected piece on the face'}
                    </button>
                    <span className="text-xs text-[var(--color-text-muted)]">Needs a selected piece and a target ratio other than Original.</span>
                  </div>
                  {facePanNote ? <p className="text-xs text-[var(--color-text-muted)]">{facePanNote}</p> : null}
                </div>
                <div className="space-y-2 rounded-xl border border-ink-border bg-ink-panel2 p-3">
                  <span className="text-xs font-medium text-white">Safe-area guides</span>
                  <span className="flex flex-wrap gap-1" role="group" aria-label="Safe-area preset">
                    {(['tiktok', 'instagram', 'youtube'] as const).map((p) => (
                      <button key={p} type="button"
                        onClick={() => patchEdit((prev) => ({ ...prev, safeAreaPreset: p }))}
                        aria-pressed={(edit.safeAreaPreset ?? 'tiktok') === p}
                        className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                          (edit.safeAreaPreset ?? 'tiktok') === p
                            ? 'bg-brand text-white'
                            : 'border border-ink-border bg-ink-panel2 text-[var(--color-text-muted)]'
                        }`}>
                        {SAFE_AREA_PRESETS[p].label}
                      </button>
                    ))}
                  </span>
                  <p className="text-xs text-[var(--color-text-muted)]">Guides show on the preview only — they are never exported.</p>
                </div>
              </div>
            )}

            {tool === 'transitions' && (
              <div className="space-y-4">
                <p className="text-sm text-[var(--color-text-muted)]">
                  The transition into the selected piece — it plays at the start of the piece and
                  consumes time inside it.
                </p>
                {selectedSegment ? (
                  selectedSegmentIndex > 0 ? (
                    <div className="space-y-3">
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
                      </div>
                      {selectedSegment.transition &&
                      selectedSegment.transition.type !== 'none' ? (
                        <label className="block">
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
                  ) : (
                    <p className="text-sm text-[var(--color-text-muted)]">
                      The first piece has nothing before it, so it cannot have an incoming
                      transition — select a later piece.
                    </p>
                  )
                ) : (
                  <p className="text-sm text-[var(--color-text-muted)]">
                    Tap a video piece on the timeline first, then pick its incoming transition.
                  </p>
                )}
                {/* Round 5 — presets store (items 13, 59). */}
                <div className="space-y-2 rounded-xl border border-ink-border bg-ink-panel2 p-3">
                  <span className="text-xs font-medium text-white">Saved transition presets</span>
                  {effectPresets.filter((p) => p.transition).length === 0 ? (
                    <p className="text-xs text-[var(--color-text-muted)]">No saved transition presets yet — set a transition on the selected piece and save it below.</p>
                  ) : (
                    <div className="flex flex-wrap gap-1">
                      {effectPresets.filter((p) => p.transition).map((p) => (
                        <span key={p.id} className="inline-flex items-center gap-1 rounded-lg border border-ink-border bg-ink-panel px-2 py-1 text-xs text-white">
                          <button type="button" onClick={() => applyEffectPreset(p.id)} className="hover:text-brand-light">{p.name}</button>
                          <button type="button" onClick={() => deleteEffectPresetById(p.id)} aria-label={`Delete preset ${p.name}`} className="text-[var(--color-text-muted)] hover:text-red-300"><X className="h-3.5 w-3.5" /></button>
                        </span>
                      ))}
                    </div>
                  )}
                  <div className="flex flex-wrap items-center gap-2 border-t border-ink-border pt-2">
                    <input type="text" value={presetName} onChange={(e) => setPresetName(e.target.value)} placeholder="Preset name" aria-label="Preset name" className="field w-40 py-1.5 text-xs" />
                    <button type="button" onClick={saveCurrentAsEffectPreset} disabled={!selectedSegment?.transition} className="btn-ghost disabled:opacity-40">Save current transition as preset</button>
                  </div>
                </div>
                {/* Round 5 — beat-synced transitions (item 38). */}
                <div className="space-y-2 rounded-xl border border-ink-border bg-ink-panel2 p-3">
                  <span className="text-xs font-medium text-white">Beat-synced transitions</span>
                  <p className="text-xs text-[var(--color-text-muted)]">
                    Split the video at every detected beat and put the chosen transition on each
                    new piece. Detect beats on a music track first (Audio tab).
                  </p>
                  <span className="flex flex-wrap gap-1" role="group" aria-label="Beat transition type">
                    {TRANSITIONS.filter((t) => t.id !== 'none').map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setBeatTransitionType(t.id)}
                        aria-pressed={beatTransitionType === t.id}
                        className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                          beatTransitionType === t.id
                            ? 'bg-brand text-white'
                            : 'border border-ink-border bg-ink-panel2 text-[var(--color-text-muted)]'
                        }`}
                      >
                        {t.label}
                      </button>
                    ))}
                  </span>
                  <div>
                    <button type="button" onClick={placeBeatTransitions} className="btn-ghost">
                      Place transitions on beats
                    </button>
                  </div>
                  {beatNote ? <p className="text-xs text-[var(--color-text-muted)]">{beatNote}</p> : null}
                </div>
              </div>
            )}

            {tool === 'filters' && (
              <div className="space-y-4">
                <p className="text-sm text-[var(--color-text-muted)]">
                  Colour looks for the selected piece — all 20 filters, with an intensity
                  slider. The look shows live in the preview.
                </p>
                {selectedSegment ? (
                  <>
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
                    {/* Round 4 — filter intensity (item 27): 0 = no filter. */}
                    <ColorSlider
                      label="Filter intensity"
                      value={selectedSegment.filterIntensity ?? 1}
                      min={0}
                      max={1}
                      step={0.05}
                      display={`${Math.round((selectedSegment.filterIntensity ?? 1) * 100)}%`}
                      onChange={(v) => patchSelectedSegment({ filterIntensity: v })}
                    />
                  </>
                ) : (
                  <p className="text-sm text-[var(--color-text-muted)]">
                    Tap a video piece on the timeline first, then pick a filter for it.
                  </p>
                )}
                {/* Round 5 — presets store (items 13, 59). */}
                <div className="space-y-2 rounded-xl border border-ink-border bg-ink-panel2 p-3">
                  <span className="text-xs font-medium text-white">Saved filter presets</span>
                  {effectPresets.filter((p) => p.filter).length === 0 ? (
                    <p className="text-xs text-[var(--color-text-muted)]">No saved filter presets yet — set a filter on the selected piece and save it below.</p>
                  ) : (
                    <div className="flex flex-wrap gap-1">
                      {effectPresets.filter((p) => p.filter).map((p) => (
                        <span key={p.id} className="inline-flex items-center gap-1 rounded-lg border border-ink-border bg-ink-panel px-2 py-1 text-xs text-white">
                          <button type="button" onClick={() => applyEffectPreset(p.id)} className="hover:text-brand-light">{p.name}</button>
                          <button type="button" onClick={() => deleteEffectPresetById(p.id)} aria-label={`Delete preset ${p.name}`} className="text-[var(--color-text-muted)] hover:text-red-300"><X className="h-3.5 w-3.5" /></button>
                        </span>
                      ))}
                    </div>
                  )}
                  <div className="flex flex-wrap items-center gap-2 border-t border-ink-border pt-2">
                    <input type="text" value={presetName} onChange={(e) => setPresetName(e.target.value)} placeholder="Preset name" aria-label="Preset name" className="field w-40 py-1.5 text-xs" />
                    <button type="button" onClick={saveCurrentAsEffectPreset} disabled={!selectedSegment?.filter} className="btn-ghost disabled:opacity-40">Save current filter as preset</button>
                  </div>
                </div>
              </div>
            )}

            {tool === 'captions' && (
              <div className="space-y-4">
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
                {/* Round 4 — caption style presets (item 37). */}
                <div>
                  <span className="text-xs text-[var(--color-text-muted)]">Caption style</span>
                  <span className="mt-2 flex flex-wrap gap-1" role="group" aria-label="Caption style preset">
                    {CAPTION_STYLE_PRESETS.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => applyCaptionPreset(p.id)}
                        aria-pressed={captionPreset === p.id}
                        className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                          captionPreset === p.id
                            ? 'bg-brand text-white'
                            : 'border border-ink-border bg-ink-panel2 text-[var(--color-text-muted)]'
                        }`}
                      >
                        {p.label}
                      </button>
                    ))}
                  </span>
                  <p className="mt-1 text-xs text-[var(--color-text-muted)]">
                    Applies to the captions auto captions added
                    {captionIds.size > 0
                      ? ` (${captionIds.size} caption${captionIds.size === 1 ? '' : 's'}).`
                      : ' — run Auto captions first, then pick a style.'}
                  </p>
                </div>
                {/* Round 4 — karaoke highlight (item 36). */}
                <label className="flex cursor-pointer items-center gap-2 text-xs text-[var(--color-text-muted)]">
                  <input
                    type="checkbox"
                    checked={karaokeOn}
                    onChange={(e) => setKaraokeOn(e.target.checked)}
                    className="accent-[#7C3AED]"
                  />
                  Karaoke highlight — the sounding word turns yellow in the preview
                </label>
                <p className="text-xs text-[var(--color-text-muted)]">
                  The export always highlights the sounding word yellow when word timings exist;
                  this toggle only affects the preview.
                </p>
                {/* Round 4 — caption translation (item 40, MyMemory, no key). */}
                <div className="space-y-2 rounded-xl border border-ink-border bg-ink-panel2 p-3">
                  <span className="text-xs font-medium text-white">Translate captions</span>
                  <div className="flex flex-wrap gap-2">
                    <select
                      value={translateLang}
                      onChange={(e) => setTranslateLang(e.target.value)}
                      aria-label="Translation language"
                      className="field min-w-0 flex-1"
                    >
                      {TRANSLATE_LANGS.map((l) => (
                        <option key={l.code} value={l.code}>
                          {l.label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => void translateCaptions()}
                      disabled={translateBusy || captionIds.size === 0}
                      className="rounded-xl bg-brand px-4 py-2.5 text-sm font-medium text-white disabled:opacity-40"
                    >
                      {translateBusy ? 'Translating…' : 'Translate'}
                    </button>
                  </div>
                  {translateNote ? (
                    <p className="text-xs text-[var(--color-text-muted)]">{translateNote}</p>
                  ) : (
                    <p className="text-xs text-[var(--color-text-muted)]">
                      Translates the auto captions with the free MyMemory service — no key
                      needed. Needs captions first.
                    </p>
                  )}
                </div>
                {/* Round 5 — word-level caption timing (item 7). */}
                <div className="space-y-2 rounded-xl border border-ink-border bg-ink-panel2 p-3">
                  <span className="text-xs font-medium text-white">Word timing — click a word to select it</span>
                  {(() => {
                    const segs = captionSegmentsFromOverlays()
                    if (segs.length === 0) {
                      return <p className="text-xs text-[var(--color-text-muted)]">No captions yet — run Auto captions first.</p>
                    }
                    return (
                      <div className="space-y-2">
                        {segs.map((seg, si) => {
                          const overlayId = captionOverlaysSorted()[si]?.id ?? ''
                          return (
                          <div key={si} className="space-y-1 rounded-lg border border-ink-border bg-ink-panel p-2">
                            <span className="text-xs text-[var(--color-text-muted)]">Caption {si + 1} · {formatDuration(seg.start)} – {formatDuration(seg.end)}</span>
                            <div className="flex flex-wrap gap-1">
                              {(seg.words ?? []).map((w, wi) => {
                                const sel = capWordSel?.overlayId === overlayId && capWordSel.wordIndex === wi
                                return (
                                  <button key={wi} type="button" onClick={() => setCapWordSel({ overlayId, wordIndex: wi })}
                                    className={`rounded-lg px-2 py-1 text-xs ${sel ? 'bg-brand text-white' : 'border border-ink-border bg-ink-panel2 text-white'}`}>
                                    {w.text} <span className="opacity-70 tabular-nums">{w.start.toFixed(2)}s</span>
                                  </button>
                                )
                              })}
                            </div>
                          </div>
                          )
                        })}
                        <div className="flex flex-wrap items-center gap-2">
                          <button type="button" onClick={() => nudgeSelectedCaptionWord(-0.1)} disabled={!capWordSel} className="btn-ghost disabled:opacity-40">−0.1s</button>
                          <button type="button" onClick={() => nudgeSelectedCaptionWord(0.1)} disabled={!capWordSel} className="btn-ghost disabled:opacity-40">+0.1s</button>
                          <button type="button" onClick={splitSelectedCaptionWord} disabled={!capWordSel} className="btn-ghost disabled:opacity-40">Split word</button>
                          <button type="button" onClick={mergeSelectedCaptionWord} disabled={!capWordSel} className="btn-ghost disabled:opacity-40">Merge with next</button>
                        </div>
                        <p className="text-xs text-[var(--color-text-muted)]">Nudge moves the selected word&apos;s start by 0.1 s; split divides it in two; merge joins it with the next word. The export uses the same timings.</p>
                      </div>
                    )
                  })()}
                </div>
              </div>
            )}

            {tool === 'canvas' && (
              <div className="space-y-4">
                <p className="text-sm text-[var(--color-text-muted)]">
                  What shows behind the video when the frame does not fill the canvas — for
                  letterboxed video, or a different ratio than the source.
                </p>
                {/* Round 4 — canvas background (items 3, 56). */}
                <div>
                  <span className="text-xs text-[var(--color-text-muted)]">Background</span>
                  <span className="mt-2 flex flex-wrap gap-1" role="group" aria-label="Canvas background">
                    {CANVAS_BG_MODES.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() =>
                          patchEdit((prev) => ({
                            ...prev,
                            canvasBg: {
                              mode: m.id,
                              color: prev.canvasBg?.color ?? '#000000',
                            },
                          }))
                        }
                        aria-pressed={(edit.canvasBg?.mode ?? 'black') === m.id}
                        className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                          (edit.canvasBg?.mode ?? 'black') === m.id
                            ? 'bg-brand text-white'
                            : 'border border-ink-border bg-ink-panel2 text-[var(--color-text-muted)]'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </span>
                </div>
                {(edit.canvasBg?.mode ?? 'black') === 'color' ? (
                  <label className="flex items-center gap-2 text-xs text-[var(--color-text-muted)]">
                    Background colour
                    <input
                      type="color"
                      value={edit.canvasBg?.color ?? '#000000'}
                      onChange={(e) =>
                        patchEdit((prev) => ({
                          ...prev,
                          canvasBg: { mode: 'color', color: e.target.value },
                        }))
                      }
                      aria-label="Canvas background colour"
                      className="h-8 w-10 cursor-pointer rounded border border-ink-border bg-transparent"
                    />
                    <span className="text-white tabular-nums">
                      {edit.canvasBg?.color ?? '#000000'}
                    </span>
                  </label>
                ) : null}
                {(edit.canvasBg?.mode ?? 'black') === 'image' ? (
                  <div className="space-y-2 rounded-xl border border-ink-border bg-ink-panel2 p-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => bgImageInputRef.current?.click()}
                        className="inline-flex items-center gap-2 rounded-xl border border-ink-border bg-ink-panel px-4 py-2.5 text-sm font-medium text-white hover:border-brand/60"
                      >
                        <ImageIcon className="h-4 w-4" />
                        {bgImageFile ? 'Change background image' : 'Upload background image'}
                      </button>
                      <input
                        ref={bgImageInputRef}
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0]
                          setBgImageFile(file ?? null)
                          setBgImageName(file?.name ?? null)
                          e.target.value = ''
                        }}
                      />
                      {bgImageFile ? (
                        <button
                          type="button"
                          onClick={() => {
                            setBgImageFile(null)
                            setBgImageName(null)
                          }}
                          className="text-xs text-red-300"
                        >
                          Remove
                        </button>
                      ) : null}
                    </div>
                    <p className="text-xs text-[var(--color-text-muted)]">
                      {bgImageName
                        ? `Background image: ${bgImageName} — it is cover-fit behind the video.`
                        : 'Pick an image to cover-fit behind the video. The file stays in this browser session and is passed to the export.'}
                    </p>
                  </div>
                ) : null}
                {(edit.canvasBg?.mode ?? 'black') === 'blur' ? (
                  <p className="text-xs text-[var(--color-text-muted)]">
                    Blur fill — the video itself, blurred and darkened, fills the canvas behind
                    the fitted video.
                  </p>
                ) : null}
                {/* Round 4 — safe-zone guides (item 55), preview only. */}
                <label className="flex cursor-pointer items-center gap-2 text-xs text-[var(--color-text-muted)]">
                  <input
                    type="checkbox"
                    checked={edit.safeZones ?? false}
                    onChange={(e) =>
                      patchEdit((prev) => ({ ...prev, safeZones: e.target.checked }))
                    }
                    className="accent-[#7C3AED]"
                  />
                  Safe-zone guides — show the TikTok safe area on the preview (never in the
                  export)
                </label>
              </div>
            )}

            {tool === 'ai' && (
              <div className="space-y-4">
                <div className="space-y-2 rounded-xl border border-ink-border bg-ink-panel2 p-3">
                  <span className="text-xs font-medium text-white">Auto Edit — one tap</span>
                  <p className="text-xs text-[var(--color-text-muted)]">
                    Cuts silences, places transitions on the detected beats, re-adds the
                    captions and centre-reframes every piece. Each step only runs when its
                    input exists — the note below says which steps ran.
                  </p>
                  <button
                    type="button"
                    onClick={() => void runAutoEdit()}
                    disabled={autoEditBusy || !project}
                    className="inline-flex items-center gap-2 rounded-xl bg-brand px-4 py-2.5 text-sm font-medium text-white disabled:opacity-40"
                  >
                    <Wand2 className="h-4 w-4" /> {autoEditBusy ? 'Auto-editing…' : 'Auto Edit'}
                  </button>
                  {autoEditNote ? (
                    <p className="text-xs text-[var(--color-text-muted)]">{autoEditNote}</p>
                  ) : null}
                </div>
                <div className="space-y-2 rounded-xl border border-ink-border bg-ink-panel2 p-3">
                  <span className="text-xs font-medium text-white">Transcript editor</span>
                  <p className="text-xs text-[var(--color-text-muted)]">
                    Words from the auto captions — tap words to select them, then cut them
                    out of the video. Run Auto captions (Captions tab) first if this list is
                    empty.
                  </p>
                  {(() => {
                    const words = transcriptWords(captionSegmentsFromOverlays())
                    const fillers = words.filter((w) => findFillerWords(captionSegmentsFromOverlays()).some((f) => f.key === w.key))
                    if (words.length === 0) {
                      return <p className="text-xs text-[var(--color-text-muted)]">No transcript yet — no captions on the timeline.</p>
                    }
                    return (
                      <>
                        <div className="flex max-h-44 flex-wrap gap-1 overflow-y-auto">
                          {words.map((w) => {
                            const selected = transcriptSel.has(w.key)
                            const isFiller = fillers.some((f) => f.key === w.key)
                            return (
                              <button
                                key={w.key}
                                type="button"
                                onClick={() =>
                                  setTranscriptSel((prev) => {
                                    const next = new Set(prev)
                                    if (next.has(w.key)) next.delete(w.key)
                                    else next.add(w.key)
                                    return next
                                  })
                                }
                                title={`${formatDuration(w.start)} – ${formatDuration(w.end)}${isFiller ? ' · filler word' : ''}`}
                                aria-pressed={selected}
                                className={`rounded-lg px-2 py-1 text-xs ${selected ? 'bg-brand text-white' : isFiller ? 'border border-amber-400/60 bg-amber-400/10 text-amber-200' : 'border border-ink-border bg-ink-panel text-[var(--color-text-muted)]'}`}
                              >
                                {w.text}
                              </button>
                            )
                          })}
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => cutTranscriptWords(transcriptSel)}
                            disabled={transcriptSel.size === 0}
                            className="rounded-xl bg-brand px-4 py-2 text-sm font-medium text-white disabled:opacity-40"
                          >
                            Cut {transcriptSel.size > 0 ? `${transcriptSel.size} selected word${transcriptSel.size === 1 ? '' : 's'}` : 'selected words'}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setTranscriptSel(new Set(findFillerWords(captionSegmentsFromOverlays()).map((w) => w.key)))
                            }
                            disabled={fillers.length === 0}
                            className="btn-ghost disabled:opacity-40"
                          >
                            Select filler words ({fillers.length})
                          </button>
                          <button type="button" onClick={() => setTranscriptSel(new Set())} className="btn-ghost">
                            Clear selection
                          </button>
                        </div>
                      </>
                    )
                  })()}
                </div>
                <div className="space-y-2 rounded-xl border border-ink-border bg-ink-panel2 p-3">
                  <span className="text-xs font-medium text-white">Filler-word removal</span>
                  <p className="text-xs text-[var(--color-text-muted)]">
                    Finds um / uh / er / erm / hmm / ah / like / “you know” in the captions and
                    cuts them out in one tap.
                  </p>
                  <button type="button" onClick={removeFillerWords} className="rounded-xl bg-brand px-4 py-2 text-sm font-medium text-white">
                    Remove all filler words
                  </button>
                </div>
                <div className="space-y-2 rounded-xl border border-ink-border bg-ink-panel2 p-3">
                  <span className="text-xs font-medium text-white">Silence highlights</span>
                  <p className="text-xs text-[var(--color-text-muted)]">
                    Shows silences as amber bands on the video track. Times are source times —
                    after cuts they may sit a little off.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" onClick={() => void loadSilenceHighlights()} disabled={silenceHlBusy} className="btn-ghost disabled:opacity-40">
                      {silenceHlBusy ? 'Listening…' : silenceHl ? 'Refresh silences' : 'Show silences on timeline'}
                    </button>
                    {silenceHl ? (
                      <button type="button" onClick={() => setSilenceHl(null)} className="btn-ghost">
                        Hide
                      </button>
                    ) : null}
                  </div>
                  {silenceHl && silenceHl.length > 0 ? (
                    <ul className="space-y-1">
                      {silenceHl.map((r, i) => (
                        <li key={i} className="flex items-center gap-2 text-xs text-[var(--color-text-muted)]">
                          <span className="min-w-0 flex-1 truncate text-white">{r.label} · {formatDuration(r.start)} – {formatDuration(r.end)}</span>
                          <button type="button" onClick={() => cutSilenceHighlight(r.start, r.end)} className="shrink-0 text-red-300 hover:text-red-200">
                            Cut
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : silenceHl ? (
                    <p className="text-xs text-[var(--color-text-muted)]">No silences of 0.5 s or longer found.</p>
                  ) : null}
                </div>
              </div>
            )}

            {tool === 'mask' && (
              <div className="space-y-4">
                <p className="text-sm text-[var(--color-text-muted)]">
                  Freeform polygon mask — click the preview to add points, drag them in the
                  list below, feather the edge, invert it, or keyframe the shape at the
                  playhead.
                </p>
                <div>
                  <span className="text-xs text-[var(--color-text-muted)]">Mask target</span>
                  <span className="mt-2 flex flex-wrap gap-1" role="group" aria-label="Mask target">
                    {(
                      [
                        { id: 'segment', label: 'Video piece', ready: !!selectedSegment },
                        { id: 'text', label: 'Text', ready: !!selectedText },
                        { id: 'sticker', label: 'Sticker', ready: !!selectedSticker },
                        { id: 'pip', label: 'PIP', ready: !!selectedPipAny },
                      ] as const
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setMaskTarget(m.id)}
                        disabled={!m.ready}
                        aria-pressed={maskTarget === m.id}
                        title={m.ready ? undefined : `Select a ${m.label.toLowerCase()} first`}
                        className={`rounded-lg px-3 py-1.5 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-40 ${
                          maskTarget === m.id
                            ? 'bg-brand text-white'
                            : 'border border-ink-border bg-ink-panel2 text-[var(--color-text-muted)]'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </span>
                </div>
                {(() => {
                  const mask = maskForTarget()
                  const targetReady =
                    (maskTarget === 'segment' && !!selectedSegment) ||
                    (maskTarget === 'text' && !!selectedText) ||
                    (maskTarget === 'sticker' && !!selectedSticker) ||
                    (maskTarget === 'pip' && !!selectedPipAny)
                  if (!targetReady) {
                    return <p className="text-sm text-[var(--color-text-muted)]">Select a video piece, text, sticker or PIP overlay first — the mask edits that item.</p>
                  }
                  const points = mask?.points ?? []
                  return (
                    <>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => setMaskPickMode((v) => !v)}
                          aria-pressed={maskPickMode}
                          className={`rounded-xl px-4 py-2.5 text-sm font-medium ${maskPickMode ? 'bg-brand text-white' : 'border border-ink-border bg-ink-panel2 text-white'}`}
                        >
                          <Crosshair className="h-4 w-4" /> {maskPickMode ? 'Click the preview to add points (on)' : 'Pick points on preview'}
                        </button>
                        <button
                          type="button"
                          onClick={() => patchMask({ ...(mask ?? DEFAULT_ADVANCED_MASK), points: DEFAULT_ADVANCED_MASK.points })}
                          className="btn-ghost"
                        >
                          Reset to rectangle
                        </button>
                        <button type="button" onClick={() => patchMask(null)} disabled={!mask} className="btn-ghost disabled:opacity-40">
                          Clear mask
                        </button>
                      </div>
                      {points.length > 0 ? (
                        <ul className="space-y-1">
                          {points.map((p, i) => (
                            <li key={i} className="flex items-center gap-2 text-xs text-[var(--color-text-muted)]">
                              <span className="w-14 shrink-0 text-white">Point {i + 1}</span>
                              <label className="flex items-center gap-1">x
                                <input type="number" min={0} max={1} step={0.01} value={p.x}
                                  onChange={(e) => patchMask({ ...(mask ?? DEFAULT_ADVANCED_MASK), points: points.map((q, j) => (j === i ? { ...q, x: Math.max(0, Math.min(1, Number(e.target.value))) } : q)) })}
                                  aria-label={`Mask point ${i + 1} x`} className="field w-20 py-1" />
                              </label>
                              <label className="flex items-center gap-1">y
                                <input type="number" min={0} max={1} step={0.01} value={p.y}
                                  onChange={(e) => patchMask({ ...(mask ?? DEFAULT_ADVANCED_MASK), points: points.map((q, j) => (j === i ? { ...q, y: Math.max(0, Math.min(1, Number(e.target.value))) } : q)) })}
                                  aria-label={`Mask point ${i + 1} y`} className="field w-20 py-1" />
                              </label>
                              <button type="button" onClick={() => patchMask({ ...(mask ?? DEFAULT_ADVANCED_MASK), points: points.filter((_, j) => j !== i) })} disabled={points.length <= 3} aria-label={`Delete mask point ${i + 1}`} className="text-red-300 hover:text-red-200 disabled:opacity-40">
                                <X className="h-4 w-4" />
                              </button>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="text-xs text-[var(--color-text-muted)]">No mask yet — turn on “Pick points on preview” and click at least 3 points, or use “Reset to rectangle”.</p>
                      )}
                      <label className="block">
                        <span className="flex items-center justify-between text-xs text-[var(--color-text-muted)]">
                          <span>Feather (soft edge)</span>
                          <span className="text-white tabular-nums">{Math.round(mask?.feather ?? 0)} px</span>
                        </span>
                        <input type="range" min={0} max={40} step={1} value={mask?.feather ?? 0}
                          onChange={(e) => patchMask({ ...(mask ?? DEFAULT_ADVANCED_MASK), feather: Number(e.target.value) })}
                          aria-label="Mask feather" className="mt-1 w-full accent-[#7C3AED]" />
                      </label>
                      <label className="flex cursor-pointer items-center gap-2 text-xs text-[var(--color-text-muted)]">
                        <input type="checkbox" checked={mask?.invert ?? false}
                          onChange={(e) => patchMask({ ...(mask ?? DEFAULT_ADVANCED_MASK), invert: e.target.checked })}
                          className="accent-[#7C3AED]" />
                        Invert — mask everything outside the polygon instead
                      </label>
                      <div className="flex flex-wrap items-center gap-2">
                        <button type="button" onClick={addMaskKeyframe} disabled={!mask || mask.points.length < 3} className="btn-ghost disabled:opacity-40">
                          Add position keyframe at playhead
                        </button>
                        <span className="text-xs text-[var(--color-text-muted)]">
                          {(mask?.keyframes ?? []).length} keyframe{(mask?.keyframes ?? []).length === 1 ? '' : 's'}
                        </span>
                      </div>
                      {maskTarget !== 'segment' ? (
                        <p className="text-xs text-amber-200">
                          Freeform masks on text, stickers and PIP apply in the export — the
                          preview shows them only on video pieces.
                        </p>
                      ) : null}
                    </>
                  )
                })()}
              </div>
            )}

            {tool === 'audiomix' && (
              <div className="space-y-4">
                <div className="space-y-2 rounded-xl border border-ink-border bg-ink-panel2 p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-medium text-white">Per-track mix</span>
                    <button type="button" onClick={enableMeters} disabled={metersOn || edit.music.length === 0} className="ml-auto btn-ghost disabled:opacity-40">
                      {metersOn ? 'Meters on' : 'Enable live meters'}
                    </button>
                  </div>
                  {edit.music.length === 0 ? (
                    <p className="text-xs text-[var(--color-text-muted)]">No audio tracks yet — add music or a voiceover in the Audio tab.</p>
                  ) : (
                    <ul className="space-y-3">
                      {edit.music.map((m) => {
                        const level = meterLevels.get(m.id) ?? 0
                        const db = level > 0 ? 20 * Math.log10(level) : -Infinity
                        return (
                          <li key={m.id}>
                            <span className="flex items-center justify-between text-xs text-[var(--color-text-muted)]">
                              <span className="min-w-0 flex-1 truncate text-white">{m.name} <span className="text-[var(--color-text-muted)]">· {m.kind}</span></span>
                              <span className="text-white tabular-nums">{Math.round(m.volume * 100)}%</span>
                            </span>
                            <span className="mt-1 flex items-center gap-2">
                              <input type="range" min={0} max={1} step={0.05} value={m.volume}
                                onChange={(e) => patchMusicTrack(m.id, { volume: Number(e.target.value) })}
                                aria-label={`Mix volume for ${m.name}`} className="min-w-0 flex-1 accent-[#7C3AED]" />
                              <span className="h-2 w-24 shrink-0 overflow-hidden rounded-full bg-black/60" title={metersOn ? `Peak ${Number.isFinite(db) ? `${db.toFixed(1)} dBFS` : 'silent'}` : 'Meters off — enable live meters to read levels'}>
                                <span className="block h-full rounded-full bg-emerald-400 transition-all" style={{ width: `${Math.round(Math.max(0, Math.min(1, level)) * 100)}%` }} />
                              </span>
                            </span>
                          </li>
                        )
                      })}
                    </ul>
                  )}
                  {metersNote ? <p className="text-xs text-[var(--color-text-muted)]">{metersNote}</p> : null}
                </div>
                <div className="space-y-2 rounded-xl border border-ink-border bg-ink-panel2 p-3">
                  <span className="text-xs font-medium text-white">Mastering</span>
                  <label className="flex cursor-pointer items-center gap-2 text-xs text-[var(--color-text-muted)]">
                    <input type="checkbox" checked={edit.mastering?.enabled ?? false}
                      onChange={(e) => patchEdit((prev) => ({ ...prev, mastering: { ...(prev.mastering ?? { enabled: false, targetLufs: -14 }), enabled: e.target.checked } }))}
                      className="accent-[#7C3AED]" />
                    Enable mastering — loudness target + true-peak limiter on export
                  </label>
                  <label className="block">
                    <span className="flex items-center justify-between text-xs text-[var(--color-text-muted)]">
                      <span>Loudness target</span>
                      <span className="text-white tabular-nums">{edit.mastering?.targetLufs ?? -14} LUFS</span>
                    </span>
                    <input type="range" min={-20} max={-8} step={1} value={edit.mastering?.targetLufs ?? -14}
                      onChange={(e) => patchEdit((prev) => ({ ...prev, mastering: { ...(prev.mastering ?? { enabled: false, targetLufs: -14 }), targetLufs: Number(e.target.value) } }))}
                      aria-label="Mastering loudness target" className="mt-1 w-full accent-[#7C3AED]" />
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" onClick={() => void measureMastering()} disabled={masteringBusy} className="btn-ghost disabled:opacity-40">
                      {masteringBusy ? 'Measuring…' : 'Measure loudness'}
                    </button>
                  </div>
                  {masteringMeasured ? (
                    <p className="text-xs text-[var(--color-text-muted)]">
                      Source: {Number.isFinite(masteringMeasured.lufsApprox) ? `${masteringMeasured.lufsApprox.toFixed(1)} LUFS` : 'unmeasurable'} · true peak {Number.isFinite(masteringMeasured.truePeakDb) ? `${masteringMeasured.truePeakDb.toFixed(1)} dBTP` : '—'}
                      {mixLufs != null && Number.isFinite(mixLufs) ? ` · mix about ${mixLufs.toFixed(1)} LUFS` : ''} (K-weighted estimate, not a broadcast meter).
                    </p>
                  ) : null}
                  {masteringNote ? <p className="text-xs text-[var(--color-text-muted)]">{masteringNote}</p> : null}
                </div>
                <div className="space-y-2 rounded-xl border border-ink-border bg-ink-panel2 p-3">
                  <span className="text-xs font-medium text-white">Ducking preset</span>
                  <span className="flex flex-wrap gap-1" role="group" aria-label="Ducking preset">
                    {(Object.keys(DUCKING_PROFILES) as DuckingProfileId[]).map((id) => (
                      <button key={id} type="button"
                        onClick={() => patchEdit((prev) => ({ ...prev, duckingProfile: id }))}
                        aria-pressed={(edit.duckingProfile ?? 'voiceover') === id}
                        title={`Music drops to ${Math.round(DUCKING_PROFILES[id].depth * 100)}% under voice`}
                        className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${(edit.duckingProfile ?? 'voiceover') === id ? 'bg-brand text-white' : 'border border-ink-border bg-ink-panel text-[var(--color-text-muted)]'}`}
                      >
                        {DUCKING_PROFILES[id].label}
                      </button>
                    ))}
                  </span>
                  <p className="text-xs text-[var(--color-text-muted)]">
                    How far music ducks under voiceover / detached audio. Per-track ducking
                    switches live in the Audio tab.
                  </p>
                </div>
              </div>
            )}

            {tool === 'colour' && (
              <div className="space-y-4">
                <div className="space-y-2 rounded-xl border border-ink-border bg-ink-panel2 p-3">
                  <span className="text-xs font-medium text-white">Scopes</span>
                  <label className="flex cursor-pointer items-center gap-2 text-xs text-[var(--color-text-muted)]">
                    <input type="checkbox" checked={scopesOn}
                      onChange={(e) => {
                        setScopesOn(e.target.checked)
                        if (e.target.checked) ensureVideoAnalyser()
                      }}
                      className="accent-[#7C3AED]" />
                    Histogram + waveform from the live preview
                  </label>
                  {scopesOn ? (
                    <>
                      <span className="text-xs text-[var(--color-text-muted)]">Histogram (luminance)</span>
                      {histData ? (
                        <svg viewBox="0 0 128 48" className="h-12 w-full" role="img" aria-label="Luminance histogram">
                          {histData.luma.filter((_, i) => i % 2 === 0).map((v, i) => (
                            <rect key={i} x={i * 2} y={48 - v * 48} width={1.5} height={Math.max(0.5, v * 48)} fill="#a78bfa" />
                          ))}
                        </svg>
                      ) : (
                        <p className="text-xs text-[var(--color-text-muted)]">Reading the preview frame…</p>
                      )}
                      <span className="text-xs text-[var(--color-text-muted)]">Waveform (preview audio)</span>
                      {waveData ? (
                        <svg viewBox="0 0 128 32" className="h-8 w-full" role="img" aria-label="Audio waveform">
                          {waveData.map((v, i) => (
                            <rect key={i} x={i} y={16 - v * 16} width={1} height={Math.max(1, v * 32)} fill="#34d399" />
                          ))}
                        </svg>
                      ) : (
                        <p className="text-xs text-[var(--color-text-muted)]">Play the preview to see the waveform — it reads the live audio, nothing is invented.</p>
                      )}
                    </>
                  ) : null}
                  {scopesNote ? <p className="text-xs text-amber-200">{scopesNote}</p> : null}
                  <p className="text-xs text-[var(--color-text-muted)]">
                    Grade backend — available in this browser: <span className="text-white">{colourGradeBackendAvailable()}</span>
                    {edit.grade?.lutId ? (
                      <>
                        {' · '}
                        <span className="text-white">
                          {BUILTIN_LUTS.find((l) => l.id === edit.grade?.lutId)?.label ??
                            (edit.customLuts ?? []).find((l) => l.id === edit.grade?.lutId)?.name ??
                            edit.grade.lutId}
                        </span>
                        {' applied'}
                        {gradeBackend ? <> — last grade ran on <span className="text-white">{gradeBackend}</span></> : ' — applying…'}
                      </>
                    ) : gradeBackend ? (
                      <> · grade applied — last grade ran on <span className="text-white">{gradeBackend}</span></>
                    ) : (
                      ' · no grade applied yet'
                    )}
                    {gradeBackend === 'cpu' && edit.grade?.lutId ? ' — CPU fallback: the LUT is skipped on this path, curves still apply.' : ''}
                  </p>
                </div>
                <div className="space-y-2 rounded-xl border border-ink-border bg-ink-panel2 p-3">
                  <span className="text-xs font-medium text-white">LUT</span>
                  <span className="flex flex-wrap gap-1" role="group" aria-label="Colour LUT">
                    <button type="button" onClick={() => applyLut(null)} aria-pressed={!edit.grade?.lutId}
                      className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${!edit.grade?.lutId ? 'bg-brand text-white' : 'border border-ink-border bg-ink-panel text-[var(--color-text-muted)]'}`}>
                      None
                    </button>
                    {BUILTIN_LUTS.map((l) => (
                      <button key={l.id} type="button" onClick={() => applyLut(l.id)} aria-pressed={edit.grade?.lutId === l.id}
                        className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${edit.grade?.lutId === l.id ? 'bg-brand text-white' : 'border border-ink-border bg-ink-panel text-[var(--color-text-muted)]'}`}>
                        {l.label}
                      </button>
                    ))}
                    {(edit.customLuts ?? []).map((l) => (
                      <button key={l.id} type="button" onClick={() => applyLut(l.id)} aria-pressed={edit.grade?.lutId === l.id}
                        className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${edit.grade?.lutId === l.id ? 'bg-brand text-white' : 'border border-ink-border bg-ink-panel text-[var(--color-text-muted)]'}`}>
                        {l.name}
                      </button>
                    ))}
                  </span>
                  <label className="flex cursor-pointer items-center gap-2 text-xs text-[var(--color-text-muted)]">
                    Import a .cube LUT
                    <input type="file" accept=".cube" className="hidden"
                      onChange={(e) => { void importCubeFile(e.target.files?.[0]); e.target.value = '' }} />
                    <span className="rounded-lg border border-ink-border bg-ink-panel px-3 py-1.5 text-xs font-semibold text-white">Choose file</span>
                  </label>
                  {lutFileNote ? <p className="text-xs text-[var(--color-text-muted)]">{lutFileNote}</p> : null}
                </div>
                <div className="space-y-2 rounded-xl border border-ink-border bg-ink-panel2 p-3">
                  <span className="text-xs font-medium text-white">Colour curves</span>
                  <span className="flex gap-1" role="group" aria-label="Curve channel">
                    {(['r', 'g', 'b'] as const).map((ch) => (
                      <button key={ch} type="button" onClick={() => setCurveChannel(ch)} aria-pressed={curveChannel === ch}
                        className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${curveChannel === ch ? 'bg-brand text-white' : 'border border-ink-border bg-ink-panel text-[var(--color-text-muted)]'}`}>
                        {ch === 'r' ? 'Red' : ch === 'g' ? 'Green' : 'Blue'}
                      </button>
                    ))}
                  </span>
                  <PointsCurveEditor
                    points={(edit.grade?.curves ?? DEFAULT_RGB_CURVES)[curveChannel]}
                    onChange={setCurveChannelPoints}
                    ariaLabel={`${curveChannel === 'r' ? 'Red' : curveChannel === 'g' ? 'Green' : 'Blue'} colour curve`}
                  />
                  <div className="flex flex-wrap gap-2">
                    <button type="button"
                      onClick={() => setCurveChannelPoints([...(edit.grade?.curves ?? DEFAULT_RGB_CURVES)[curveChannel], { x: 0.5, y: 0.5 }])}
                      className="btn-ghost">Add point</button>
                    <button type="button"
                      onClick={() => patchEdit((prev) => ({ ...prev, grade: { ...(prev.grade ?? {}), curves: DEFAULT_RGB_CURVES } }))}
                      className="btn-ghost">Reset curves</button>
                  </div>
                  <p className="text-xs text-[var(--color-text-muted)]">Drag points — double-click one to delete it. The grade runs through the same shared helper in preview and export.</p>
                </div>
                <div className="space-y-2 rounded-xl border border-ink-border bg-ink-panel2 p-3">
                  <span className="text-xs font-medium text-white">HSL</span>
                  <span className="flex flex-wrap gap-1" role="group" aria-label="HSL colour band">
                    {HSL_BANDS.map((b) => (
                      <button key={b.id} type="button" onClick={() => setHslBand(b.id)} aria-pressed={hslBand === b.id}
                        className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${hslBand === b.id ? 'bg-brand text-white' : 'border border-ink-border bg-ink-panel text-[var(--color-text-muted)]'}`}>
                        {b.label}
                      </button>
                    ))}
                  </span>
                  {(Object.keys((edit.grade?.hsl ?? DEFAULT_HSL_ADJUST)[hslBand]) as ('hue' | 'saturation' | 'lightness')[]).map((field) => (
                    <label key={field} className="block">
                      <span className="flex items-center justify-between text-xs text-[var(--color-text-muted)]">
                        <span>{field === 'hue' ? 'Hue shift' : field === 'saturation' ? 'Saturation' : 'Lightness'}</span>
                        <span className="text-white tabular-nums">{((edit.grade?.hsl ?? DEFAULT_HSL_ADJUST)[hslBand][field]).toFixed(2)}</span>
                      </span>
                      <input type="range" min={-1} max={1} step={0.05} value={(edit.grade?.hsl ?? DEFAULT_HSL_ADJUST)[hslBand][field]}
                        onChange={(e) => setHslBandValue(hslBand, field, Number(e.target.value))}
                        aria-label={`${HSL_BANDS.find((b) => b.id === hslBand)?.label} ${field}`} className="mt-1 w-full accent-[#7C3AED]" />
                    </label>
                  ))}
                  <button type="button"
                    onClick={() => patchEdit((prev) => ({ ...prev, grade: { ...(prev.grade ?? {}), hsl: DEFAULT_HSL_ADJUST } }))}
                    className="btn-ghost">Reset HSL</button>
                </div>
                <div className="space-y-2 rounded-xl border border-ink-border bg-ink-panel2 p-3">
                  <span className="text-xs font-medium text-white">Adjustment layers</span>
                  <p className="text-xs text-[var(--color-text-muted)]">
                    A time-ranged layer that grades everything below it on the timeline.
                  </p>
                  {(edit.adjustmentLayers ?? []).length === 0 ? (
                    <p className="text-xs text-[var(--color-text-muted)]">No adjustment layers yet.</p>
                  ) : (
                    <ul className="space-y-1">
                      {(edit.adjustmentLayers ?? []).map((l) => (
                        <li key={l.id} className="flex items-center gap-2 rounded-lg border border-ink-border bg-ink-panel px-3 py-2 text-xs text-white">
                          <span className="min-w-0 flex-1 truncate">
                            {formatDuration(l.start)} – {formatDuration(l.end)} · {FILTERS.find((f) => f.id === l.filter)?.label ?? l.filter}
                            {l.lutId ? ` · LUT ${BUILTIN_LUTS.find((b) => b.id === l.lutId)?.label ?? (edit.customLuts ?? []).find((c) => c.id === l.lutId)?.name ?? l.lutId}` : ''}
                          </span>
                          <button type="button" onClick={() => patchEdit((prev) => ({ ...prev, adjustmentLayers: (prev.adjustmentLayers ?? []).filter((x) => x.id !== l.id) }))} className="shrink-0 text-red-300 hover:text-red-200">Remove</button>
                        </li>
                      ))}
                    </ul>
                  )}
                  <div className="flex flex-wrap items-end gap-2">
                    <label className="text-xs text-[var(--color-text-muted)]">Start (s)
                      <input type="number" min={0} max={total} step={0.1} value={adjStart} onChange={(e) => setAdjStart(Number(e.target.value))} aria-label="Adjustment layer start" className="field ml-1 w-20 py-1" />
                    </label>
                    <label className="text-xs text-[var(--color-text-muted)]">End (s)
                      <input type="number" min={0} max={total} step={0.1} value={adjEnd} onChange={(e) => setAdjEnd(Number(e.target.value))} aria-label="Adjustment layer end" className="field ml-1 w-20 py-1" />
                    </label>
                    <label className="text-xs text-[var(--color-text-muted)]">Filter
                      <select value={adjFilter} onChange={(e) => setAdjFilter(e.target.value as FilterId)} aria-label="Adjustment layer filter" className="field ml-1 py-1">
                        {FILTERS.map((f) => (<option key={f.id} value={f.id}>{f.label}</option>))}
                      </select>
                    </label>
                    <label className="text-xs text-[var(--color-text-muted)]">LUT
                      <select value={adjLut} onChange={(e) => setAdjLut(e.target.value)} aria-label="Adjustment layer LUT" className="field ml-1 py-1">
                        <option value="">None</option>
                        {BUILTIN_LUTS.map((l) => (<option key={l.id} value={l.id}>{l.label}</option>))}
                        {(edit.customLuts ?? []).map((l) => (<option key={l.id} value={l.id}>{l.name}</option>))}
                      </select>
                    </label>
                    <button type="button"
                      onClick={() => {
                        if (adjEnd <= adjStart) { setLutFileNote('The layer end must be after its start.'); return }
                        const layer: AdjustmentLayer = { id: newId(), start: adjStart, end: adjEnd, filter: adjFilter, lutId: adjLut || null }
                        patchEdit((prev) => ({ ...prev, adjustmentLayers: [...(prev.adjustmentLayers ?? []), layer] }))
                      }}
                      className="rounded-xl bg-brand px-4 py-2 text-sm font-medium text-white">Add layer</button>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Round 4 — export dialog (items 13, 46, 58–61). */}
          {showExport ? (
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Export options"
              className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
              onClick={() => setShowExport(false)}
            >
              <div
                className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-ink-border bg-ink-panel p-5"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-lg font-semibold text-white">Export</h2>
                  <button
                    type="button"
                    onClick={() => setShowExport(false)}
                    aria-label="Close export options"
                    className="rounded-lg border border-ink-border p-2 text-[var(--color-text-muted)] hover:text-white"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <div className="mt-4 space-y-4">
                  <div>
                    <span className="text-xs text-[var(--color-text-muted)]">Frame rate</span>
                    <span className="mt-2 flex gap-1" role="group" aria-label="Export frame rate">
                      {([24, 30] as const).map((f) => (
                        <button
                          key={f}
                          type="button"
                          onClick={() => setExportFps(f)}
                          aria-pressed={exportFps === f}
                          className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                            exportFps === f
                              ? 'bg-brand text-white'
                              : 'border border-ink-border bg-ink-panel2 text-[var(--color-text-muted)]'
                          }`}
                        >
                          {f} fps
                        </button>
                      ))}
                    </span>
                  </div>
                  <div>
                    <span className="text-xs text-[var(--color-text-muted)]">Quality</span>
                    <span className="mt-2 flex gap-1" role="group" aria-label="Export quality">
                      {(['lower', 'recommended', 'higher'] as const).map((q) => (
                        <button
                          key={q}
                          type="button"
                          onClick={() => setExportQuality(q)}
                          aria-pressed={exportQuality === q}
                          className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                            exportQuality === q
                              ? 'bg-brand text-white'
                              : 'border border-ink-border bg-ink-panel2 text-[var(--color-text-muted)]'
                          }`}
                        >
                          {q[0].toUpperCase() + q.slice(1)} ·{' '}
                          {(EXPORT_BITRATES[q] / 1_000_000).toFixed(0)} Mbps
                        </button>
                      ))}
                    </span>
                  </div>
                  <div>
                    <span className="text-xs text-[var(--color-text-muted)]">
                      Resolution (long edge)
                    </span>
                    <span className="mt-2 flex flex-wrap gap-1" role="group" aria-label="Export resolution">
                      {EXPORT_RESOLUTIONS.map((r) => (
                        <button
                          key={r.id}
                          type="button"
                          onClick={() => setExportRes(r.id as 360 | 480 | 720 | 1080)}
                          aria-pressed={exportRes === r.id}
                          className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                            exportRes === r.id
                              ? 'bg-brand text-white'
                              : 'border border-ink-border bg-ink-panel2 text-[var(--color-text-muted)]'
                          }`}
                        >
                          {r.label}
                        </button>
                      ))}
                    </span>
                  </div>
                  <label className="flex cursor-pointer items-center gap-2 text-xs text-[var(--color-text-muted)]">
                    <input
                      type="checkbox"
                      checked={exportAudioOnly}
                      onChange={(e) => {
                        setExportAudioOnly(e.target.checked)
                        if (e.target.checked) setExportNoAudio(false)
                      }}
                      className="accent-[#7C3AED]"
                    />
                    Audio only — export just the mixed audio, no video
                  </label>
                  <label className="flex cursor-pointer items-center gap-2 text-xs text-[var(--color-text-muted)]">
                    <input
                      type="checkbox"
                      checked={exportNoAudio}
                      onChange={(e) => {
                        setExportNoAudio(e.target.checked)
                        if (e.target.checked) setExportAudioOnly(false)
                      }}
                      disabled={exportAudioOnly}
                      className="accent-[#7C3AED]"
                    />
                    Without audio — export the video with no sound
                  </label>
                  <p className="rounded-xl border border-ink-border bg-ink-panel2 px-3 py-2 text-xs text-[var(--color-text-muted)]">
                    Format: WebM everywhere, MP4 where this browser supports it — no MOV (no
                    browser can encode MOV). The export records in real time, so a 30-second
                    edit takes about 30 seconds; keep this tab open and visible.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={downloadPosterFrame}
                      className="btn-ghost"
                    >
                      <ImageIcon className="h-4 w-4" /> Download poster frame
                    </button>
                    <button
                      type="button"
                      onClick={() => void pickPosterFrames()}
                      disabled={posterBusy}
                      className="btn-ghost disabled:opacity-40"
                    >
                      <Film className="h-4 w-4" />
                      {posterBusy ? 'Scanning…' : 'Best-frame poster picker'}
                    </button>
                  </div>
                  {posterNote ? (
                    <p className="text-xs text-[var(--color-text-muted)]">{posterNote}</p>
                  ) : null}
                  {posterCandidates && posterCandidates.length > 0 ? (
                    <div className="flex flex-wrap gap-2">
                      {posterCandidates.map((c, i) => (
                        <button
                          key={i}
                          type="button"
                          onClick={() => downloadPosterCandidate(c)}
                          title={`Poster at ${formatDuration(c.time)}${c.hasFace ? ' — has a face' : ''}`}
                          className="relative overflow-hidden rounded-xl border border-ink-border hover:border-brand/60"
                        >
                          <img
                            src={c.url}
                            alt={`Poster candidate at ${formatDuration(c.time)}`}
                            className="h-20 w-[112px] object-cover"
                          />
                          <span className="absolute bottom-1 left-1 rounded bg-black/70 px-1 text-[10px] text-white tabular-nums">
                            {formatDuration(c.time)}
                            {c.hasFace ? ' · face' : ''}
                          </span>
                        </button>
                      ))}
                    </div>
                  ) : null}
                  {/* Round 5 — export advanced (items 49–54). */}
                  <div className="space-y-2 rounded-xl border border-ink-border bg-ink-panel2 p-3">
                    <span className="text-xs font-medium text-white">Still image & GIF</span>
                    <div className="flex flex-wrap gap-2">
                      <button type="button" onClick={() => void snapshotPng()} className="btn-ghost">
                        <ImageIcon className="h-4 w-4" /> Snapshot PNG
                      </button>
                      <button type="button" onClick={() => void exportGif()} disabled={gifBusy} className="btn-ghost disabled:opacity-40">
                        <Film className="h-4 w-4" /> {gifBusy ? 'Rendering GIF…' : 'Export selected piece as GIF'}
                      </button>
                    </div>
                    {snapshotNote ? <p className="text-xs text-[var(--color-text-muted)]">{snapshotNote}</p> : null}
                    {gifNote ? <p className="text-xs text-[var(--color-text-muted)]">{gifNote}</p> : null}
                    <p className="text-xs text-[var(--color-text-muted)]">GIFs are small and low frame-rate by design — {gifEncodeLimits().maxFps} fps, {gifEncodeLimits().maxWidth} px wide, up to {gifEncodeLimits().maxSeconds}s per piece.</p>
                  </div>
                  <div className="space-y-2 rounded-xl border border-ink-border bg-ink-panel2 p-3">
                    <span className="text-xs font-medium text-white">Batch & subtitles</span>
                    <div className="flex flex-wrap gap-2">
                      <button type="button" onClick={() => void batchExport()} disabled={batchBusy} className="btn-ghost disabled:opacity-40">
                        <Download className="h-4 w-4" /> {batchBusy ? 'Exporting pieces…' : 'Export all pieces'}
                      </button>
                      <button type="button" onClick={() => downloadCaptions('srt')} className="btn-ghost">Captions .srt</button>
                      <button type="button" onClick={() => downloadCaptions('vtt')} className="btn-ghost">Captions .vtt</button>
                      <button type="button" onClick={downloadMarkers} className="btn-ghost">Download markers</button>
                    </div>
                    {batchNote ? <p className="text-xs text-[var(--color-text-muted)]">{batchNote}</p> : null}
                    <p className="text-xs text-[var(--color-text-muted)]">“Export all pieces” renders every video piece as its own file, one after another. Captions download only when captions exist; markers list the timeline markers and clip notes.</p>
                  </div>
                  <div className="space-y-2 rounded-xl border border-ink-border bg-ink-panel2 p-3">
                    <span className="text-xs font-medium text-white">Render queue</span>
                    <p className="text-xs text-[var(--color-text-muted)]">Queue exports and run them one after another — {renderQueueProgress(renderQueue).done} of {renderQueueProgress(renderQueue).total} finished.</p>
                    <div className="flex flex-wrap gap-2">
                      <button type="button" onClick={enqueueFullExport} className="btn-ghost">Queue full export</button>
                      <button type="button" onClick={() => enqueuePieceExport(selectedSegmentIndex >= 0 ? selectedSegmentIndex : 0)} className="btn-ghost">Queue selected piece</button>
                      <button type="button" onClick={() => void runQueue()} disabled={queueRunning || renderQueue.jobs.filter((j) => j.status === 'queued').length === 0} className="btn-ghost disabled:opacity-40">
                        {queueRunning ? 'Running queue…' : 'Run queue'}
                      </button>
                      <button type="button" onClick={() => setRenderQueue((prev) => clearFinishedJobs(prev))} disabled={renderQueue.jobs.filter((j) => j.status === 'done' || j.status === 'failed' || j.status === 'cancelled').length === 0} className="btn-ghost disabled:opacity-40">Clear finished</button>
                    </div>
                    {renderQueue.jobs.length > 0 ? (
                      <ul className="space-y-1">
                        {renderQueue.jobs.map((j) => (
                          <li key={j.id} className="flex items-center gap-2 text-xs text-[var(--color-text-muted)]">
                            <span className="min-w-0 flex-1 truncate text-white">{j.name}</span>
                            <span className="shrink-0">{j.status}{j.error ? ` — ${j.error}` : ''}</span>
                            {j.status === 'queued' ? (
                              <button type="button" onClick={() => setRenderQueue((prev) => cancelRenderJob(prev, j.id))} className="shrink-0 text-red-300">Cancel</button>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-xs text-[var(--color-text-muted)]">Nothing queued yet.</p>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setShowExport(false)
                        void exportEdit()
                      }}
                      disabled={exporting || !videoUrl}
                      className="rounded-xl btn-aurora px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-40"
                    >
                      <Download className="h-4 w-4" /> {exporting ? 'Exporting…' : 'Export'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowExport(false)}
                      className="btn-ghost"
                    >
                      Cancel
                    </button>
                  </div>
                  {exportHistory.length > 0 ? (
                    <div className="space-y-2 border-t border-ink-border pt-3">
                      <span className="text-xs font-medium text-white">
                        This session&apos;s exports
                      </span>
                      <ul className="space-y-1">
                        {exportHistory.map((r) => (
                          <li
                            key={r.id}
                            className="flex items-center gap-2 text-xs text-[var(--color-text-muted)]"
                          >
                            <span className="min-w-0 flex-1 truncate text-white">{r.name}</span>
                            <span className="tabular-nums">
                              {formatDuration(r.seconds)} · {formatBytes(r.size)}
                            </span>
                            <a
                              href={r.url}
                              download={r.name}
                              className="inline-flex shrink-0 items-center gap-1 text-brand-light hover:text-white"
                            >
                              <Download className="h-3.5 w-3.5" /> Download
                            </a>
                          </li>
                        ))}
                      </ul>
                      <p className="text-xs text-[var(--color-text-muted)]">
                        Exports stay downloadable while this tab is open.
                      </p>
                    </div>
                  ) : null}
                </div>
              </div>
            </div>
          ) : null}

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
