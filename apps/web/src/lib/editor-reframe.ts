/**
 * Studio Editor — auto reframe + stabilization attempt + best-frame
 * poster picker (round 4, §4 + items 11, 12, 57, 66, 67).
 *
 * Reframe windows are 0..1 fractions of the SOURCE frame and are
 * stored on the segment as `seg.crop` — so preview and export already
 * share the crop path and nothing else has to change.
 *
 * Stabilization is an ATTEMPT, honestly limited: the sampled motion
 * estimate is a centroid-of-difference against the first frame at
 * ~4 fps, smoothed. When the estimate is noise (mean |offset| <
 * 0.002, or the series is not smooth) `computeStabilization` returns
 * null and the UI shows "Could not measure camera motion in this
 * clip" — the toggle stays off. Never a static-zoom fake.
 *
 * Face detection uses MediaPipe FaceDetector (tasks-vision, dynamic
 * import from CDN at runtime — same pattern as editor-segmentation.ts).
 */

import type { VideoKeyframe, VideoSegment } from './editor-model'
import { segmentPosFromSource, segmentSourceAt, segmentTimelineLength } from './editor-model'
import { decodeFileToMono } from './editor-beats'

export interface ReframeWindow {
  x: number
  y: number
  w: number
  h: number
}

export interface FaceBox {
  x: number
  y: number
  w: number
  h: number
}

export interface StabilizationData {
  /** Counter-translate offsets, 0..1 of frame size (apply as -dx, -dy). */
  dx: number[]
  dy: number[]
  times: number[]
}

export interface SharpestFrameResult {
  /** Source time of the sharpest sampled frame. */
  time: number
  /** Laplacian variance (higher = sharper). */
  score: number
}

const TASKS_VISION_URL =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs'
const TASKS_VISION_WASM_URL =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm'
const FACE_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/latest/blaze_face_short_range.tflite'

/** Largest window of `targetRatio` (w/h) centred on the source. */
export function centerReframeWindow(
  sourceW: number,
  sourceH: number,
  targetRatio: number,
): ReframeWindow {
  const sourceRatio = sourceW / sourceH
  if (sourceRatio >= targetRatio) {
    // Source is wider: crop the sides.
    const w = sourceH * targetRatio
    return { x: (sourceW - w) / 2 / sourceW, y: 0, w: w / sourceW, h: 1 }
  }
  const h = sourceW / targetRatio
  return { x: 0, y: (sourceH - h) / 2 / sourceH, w: 1, h: h / sourceH }
}

/**
 * Window of `targetRatio` centred on the face (clamped inside the
 * frame); falls back to `centerReframeWindow` when the face is null.
 * The face is kept in the upper-middle of the window (face centre at
 * ~40% from the top) so heads are not cut in portrait crops.
 */
export function faceReframeWindow(
  face: FaceBox | null,
  sourceW: number,
  sourceH: number,
  targetRatio: number,
): ReframeWindow {
  if (!face) return centerReframeWindow(sourceW, sourceH, targetRatio)
  const sourceRatio = sourceW / sourceH
  const fx = (face.x + face.w / 2) * sourceW
  const fy = (face.y + face.h / 2) * sourceH
  if (sourceRatio >= targetRatio) {
    const w = sourceH * targetRatio
    const cx = Math.max(w / 2, Math.min(sourceW - w / 2, fx))
    return { x: (cx - w / 2) / sourceW, y: 0, w: w / sourceW, h: 1 }
  }
  const h = sourceW / targetRatio
  // Face centre sits at 40% down the window, not dead centre.
  const cy = Math.max(h * 0.4, Math.min(sourceH - h * 0.6, fy))
  const y = cy - h * 0.4
  return { x: 0, y: y / sourceH, w: 1, h: h / sourceH }
}

/**
 * Face-aware punch-in (round 4, item 66): a crop window `zoom`x tighter
 * than the full frame, centred on the face (clamped inside the frame).
 * `zoom` 1 = full frame, 2 = half the frame around the face.
 */
export function facePunchInWindow(
  face: FaceBox | null,
  sourceW: number,
  sourceH: number,
  zoom: number,
): ReframeWindow {
  const z = Math.max(1, Math.min(3, zoom))
  const w = sourceW / z
  const h = sourceH / z
  if (!face) {
    return { x: (sourceW - w) / 2 / sourceW, y: (sourceH - h) / 2 / sourceH, w: w / sourceW, h: h / sourceH }
  }
  const fx = (face.x + face.w / 2) * sourceW
  const fy = (face.y + face.h / 2) * sourceH
  const cx = Math.max(w / 2, Math.min(sourceW - w / 2, fx))
  const cy = Math.max(h / 2, Math.min(sourceH - h / 2, fy))
  return { x: (cx - w / 2) / sourceW, y: (cy - h / 2) / sourceH, w: w / sourceW, h: h / sourceH }
}

// ---------------------------------------------------------------------------
// Face detection (MediaPipe FaceDetector, IMAGE mode)
// ---------------------------------------------------------------------------

interface MpFaceDetection {
  boundingBox?: { originX: number; originY: number; width: number; height: number }
}

interface FaceDetectorResult {
  detections?: MpFaceDetection[]
  close?(): void
}

interface FaceDetectorInstance {
  detect(image: HTMLCanvasElement): FaceDetectorResult
  close(): void
}

interface FaceTasksVisionModule {
  FilesetResolver: { forVisionTasks(wasmPath: string): Promise<unknown> }
  FaceDetector: {
    createFromOptions(
      vision: unknown,
      options: { baseOptions: { modelAssetPath: string; delegate: 'GPU' | 'CPU' }; runningMode: 'IMAGE' },
    ): Promise<FaceDetectorInstance>
  }
}

let faceDetector: FaceDetectorInstance | null = null
let faceLoadPromise: Promise<FaceDetectorInstance> | null = null

async function loadFaceDetector(): Promise<FaceDetectorInstance> {
  if (faceDetector) return faceDetector
  if (faceLoadPromise) return faceLoadPromise
  faceLoadPromise = (async () => {
    try {
      const vision = (await import(/* @vite-ignore */ TASKS_VISION_URL)) as unknown as FaceTasksVisionModule
      if (!vision?.FilesetResolver || !vision?.FaceDetector) {
        throw new Error('tasks-vision bundle did not export the expected API')
      }
      const fileset = await vision.FilesetResolver.forVisionTasks(TASKS_VISION_WASM_URL)
      try {
        faceDetector = await vision.FaceDetector.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: FACE_MODEL_URL, delegate: 'GPU' },
          runningMode: 'IMAGE',
        })
      } catch {
        faceDetector = await vision.FaceDetector.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: FACE_MODEL_URL, delegate: 'CPU' },
          runningMode: 'IMAGE',
        })
      }
      return faceDetector
    } catch (err) {
      faceLoadPromise = null
      const message = err instanceof Error ? err.message : String(err ?? 'unknown error')
      throw new Error(`Face detection could not load: ${message}`)
    }
  })()
  return faceLoadPromise
}

function loadVideoElement(file: File): Promise<HTMLVideoElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const video = document.createElement('video')
    video.preload = 'auto'
    video.muted = true
    video.playsInline = true
    const onLoaded = () => {
      video.removeEventListener('loadedmetadata', onLoaded)
      video.removeEventListener('error', onError)
      resolve(video)
    }
    const onError = () => {
      video.removeEventListener('loadedmetadata', onLoaded)
      video.removeEventListener('error', onError)
      URL.revokeObjectURL(url)
      reject(new Error('Could not load this video.'))
    }
    video.addEventListener('loadedmetadata', onLoaded)
    video.addEventListener('error', onError)
    video.src = url
  })
}

function seekVideo(video: HTMLVideoElement, t: number): Promise<void> {
  return new Promise((resolve) => {
    let done = false
    const finish = () => {
      if (done) return
      done = true
      video.removeEventListener('seeked', finish)
      resolve()
    }
    video.addEventListener('seeked', finish)
    video.currentTime = Math.min(t, Math.max(0, (video.duration || 1) - 0.05))
    setTimeout(finish, 2000)
  })
}

/**
 * Detect faces at the given SOURCE times. Returns the largest face box
 * per time (0..1 fractions of the frame) or null when no face is found
 * there. Throws a plain Error when the model cannot load.
 */
export async function detectFaceWindows(
  file: File,
  sampleTimes: number[],
): Promise<Map<number, FaceBox | null>> {
  const detector = await loadFaceDetector()
  const video = await loadVideoElement(file)
  const out = new Map<number, FaceBox | null>()
  const canvas = document.createElement('canvas')
  canvas.width = 320
  canvas.height = 180
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    for (const t of sampleTimes) out.set(t, null)
    return out
  }
  for (const t of sampleTimes) {
    try {
      await seekVideo(video, t)
      if (video.readyState < 2 || video.videoWidth < 1) {
        out.set(t, null)
        continue
      }
      const scale = Math.min(1, 320 / video.videoWidth)
      canvas.width = Math.max(2, Math.round(video.videoWidth * scale))
      canvas.height = Math.max(2, Math.round(video.videoHeight * scale))
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
      const result = detector.detect(canvas)
      const detections = result.detections ?? []
      let best: FaceBox | null = null
      let bestArea = 0
      for (const d of detections) {
        const box = d.boundingBox
        if (!box) continue
        const fb: FaceBox = {
          x: box.originX / canvas.width,
          y: box.originY / canvas.height,
          w: box.width / canvas.width,
          h: box.height / canvas.height,
        }
        const area = fb.w * fb.h
        if (area > bestArea) {
          bestArea = area
          best = fb
        }
      }
      result.close?.()
      out.set(t, best)
    } catch {
      out.set(t, null)
    }
  }
  return out
}

// ---------------------------------------------------------------------------
// Stabilization attempt (round 4, §4 + item 11)
// ---------------------------------------------------------------------------

interface GrayFrame {
  data: Float32Array
  w: number
  h: number
}

function toGray(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D): GrayFrame {
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const px = image.data
  const gray = new Float32Array(canvas.width * canvas.height)
  for (let i = 0, j = 0; i < px.length; i += 4, j++) {
    gray[j] = 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]
  }
  return { data: gray, w: canvas.width, h: canvas.height }
}

/**
 * Centroid of the absolute difference between `frame` and `base`,
 * in 0..1 of frame size, relative to the frame centre. Only pixels
 * whose difference exceeds 24/255 count, so flat noise does not pull
 * the centroid. Returns null when there is (almost) no difference.
 */
function diffCentroid(frame: GrayFrame, base: GrayFrame): { x: number; y: number } | null {
  let sumW = 0
  let sumX = 0
  let sumY = 0
  const n = frame.data.length
  for (let i = 0; i < n; i++) {
    const d = Math.abs(frame.data[i] - base.data[i])
    if (d < 24) continue
    const x = (i % frame.w) / frame.w
    const y = Math.floor(i / frame.w) / frame.h
    sumW += d
    sumX += d * x
    sumY += d * y
  }
  if (sumW <= 0) return null
  return { x: sumX / sumW - 0.5, y: sumY / sumW - 0.5 }
}

function smoothSeries(values: number[]): number[] {
  if (values.length < 3) return [...values]
  const out: number[] = []
  for (let i = 0; i < values.length; i++) {
    const a = values[Math.max(0, i - 1)]
    const b = values[i]
    const c = values[Math.min(values.length - 1, i + 1)]
    out.push((a + 2 * b + c) / 4)
  }
  return out
}

/**
 * Attempt to measure camera motion in a segment: sample at ~4 fps into
 * small canvases, estimate per-sample translation by centroid-of-
 * difference against the first frame, smooth the series. Returns the
 * smoothed counter-translate offsets (apply as -dx, -dy) or null when
 * the estimate is noise — mean |offset| < 0.002, or the series is not
 * smooth (mean |second difference| >= mean |offset|), or fewer than 4
 * usable samples. The caller applies the offsets inside a 10% crop
 * margin (extra scale 1.1). Never throws for unmeasurable motion —
 * that is a null, not an error.
 */
export async function computeStabilization(
  file: File,
  seg: VideoSegment,
): Promise<StabilizationData | null> {
  const video = await loadVideoElement(file)
  const duration = video.duration
  if (!Number.isFinite(duration) || duration <= 0) return null
  const segLen = segmentTimelineLength(seg)
  if (segLen < 0.5) return null
  const canvas = document.createElement('canvas')
  canvas.width = 96
  canvas.height = 54
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  const step = 0.25 // ~4 fps of timeline time
  const times: number[] = []
  const rawX: number[] = []
  const rawY: number[] = []
  let base: GrayFrame | null = null
  // Sample in SOURCE time: frozen segments hold one frame (no motion
  // to measure), reversed segments mirror — both are honest nulls.
  if (seg.freezeSeconds > 0) return null
  for (let pos = 0; pos <= segLen + 0.001; pos += step) {
    const sourceTime = segmentSourceAt(seg, pos)
    if (sourceTime > seg.sourceEnd) break
    await seekVideo(video, sourceTime)
    if (video.readyState < 2 || video.videoWidth < 1) continue
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
    const gray = toGray(canvas, ctx)
    if (!base) {
      base = gray
      times.push(pos)
      rawX.push(0)
      rawY.push(0)
      continue
    }
    const centroid = diffCentroid(gray, base)
    if (!centroid) continue
    times.push(pos)
    rawX.push(centroid.x)
    rawY.push(centroid.y)
  }
  if (times.length < 4) return null
  const dx = smoothSeries(rawX)
  const dy = smoothSeries(rawY)
  const meanAbs =
    (dx.reduce((s, v) => s + Math.abs(v), 0) + dy.reduce((s, v) => s + Math.abs(v), 0)) /
    (2 * dx.length)
  if (meanAbs < 0.002) return null
  // Smoothness: a real camera drift changes slowly; per-frame jitter
  // (second differences as large as the offsets themselves) is noise.
  let secondDiff = 0
  for (let i = 1; i < dx.length - 1; i++) {
    secondDiff += Math.abs(dx[i + 1] - 2 * dx[i] + dx[i - 1])
    secondDiff += Math.abs(dy[i + 1] - 2 * dy[i] + dy[i - 1])
  }
  const meanSecondDiff = secondDiff / Math.max(1, 2 * (dx.length - 2))
  if (meanSecondDiff >= meanAbs) return null
  return { dx, dy, times }
}

// ---------------------------------------------------------------------------
// Best-frame poster picker (round 4, item 67): sharpest sampled frame
// ---------------------------------------------------------------------------

/** Laplacian variance of a canvas's luminance (higher = sharper). Pure. */
export function scoreFrameSharpness(canvas: HTMLCanvasElement): number {
  const ctx = canvas.getContext('2d')
  if (!ctx || canvas.width < 3 || canvas.height < 3) return 0
  const w = canvas.width
  const h = canvas.height
  const image = ctx.getImageData(0, 0, w, h)
  const px = image.data
  const gray = new Float32Array(w * h)
  for (let i = 0, j = 0; i < px.length; i += 4, j++) {
    gray[j] = 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]
  }
  let sum = 0
  let sumSq = 0
  let n = 0
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x
      const lap =
        -4 * gray[i] + gray[i - 1] + gray[i + 1] + gray[i - w] + gray[i + w]
      sum += lap
      sumSq += lap * lap
      n++
    }
  }
  if (n === 0) return 0
  const mean = sum / n
  return sumSq / n - mean * mean
}

/**
 * Pick the sharpest frame among `sampleTimes` (default: 8 evenly spaced
 * times across the file). Returns the source time + score. The caller
 * may combine this with face data; sharpness alone never claims a face.
 */
export async function pickSharpestFrame(
  file: File,
  sampleTimes?: number[],
): Promise<SharpestFrameResult> {
  const video = await loadVideoElement(file)
  const duration = video.duration
  if (!Number.isFinite(duration) || duration <= 0) {
    return { time: 0, score: 0 }
  }
  const times =
    sampleTimes && sampleTimes.length > 0
      ? sampleTimes
      : Array.from({ length: 8 }, (_, i) => ((i + 0.5) / 8) * duration)
  const canvas = document.createElement('canvas')
  canvas.width = 160
  canvas.height = 90
  const ctx = canvas.getContext('2d')
  if (!ctx) return { time: times[0] ?? 0, score: 0 }
  let best: SharpestFrameResult = { time: times[0] ?? 0, score: -1 }
  for (const t of times) {
    await seekVideo(video, t)
    if (video.readyState < 2 || video.videoWidth < 1) continue
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
    const score = scoreFrameSharpness(canvas)
    if (score > best.score) best = { time: t, score: Math.round(score * 100) / 100 }
  }
  return best.score < 0 ? { time: times[0] ?? 0, score: 0 } : best
}

// ---------------------------------------------------------------------------
// Round 5 — per-face reframe pan keyframes (item 10) + auto-zoom on
// speaker change (item 60)
// ---------------------------------------------------------------------------

export interface FacePanResult {
  /** Video keyframes (t 0..1 of the segment) panning the crop window to the face. */
  keyframes: VideoKeyframe[]
  /** Samples where a face was actually found. */
  facesFound: number
  samples: number
  note: string
}

/**
 * Face-tracked pan keyframes (round 5, item 10): detect the largest
 * face at ~2 fps across the segment (MediaPipe FaceDetector on proxy
 * frames, via `detectFaceWindows`), then emit video keyframes whose x
 * offset moves the reframe window onto the face. The caller sets
 * `seg.crop` to the target-ratio window first (centre or the face
 * window at the first sample) — the keyframes only PAN it. When no
 * face is found at a sample the previous position holds; when no face
 * is found anywhere the keyframes are all x = 0, i.e. the centre
 * reframe — the honest fallback, stated in `note`.
 */
export async function computeFacePanKeyframes(
  file: File,
  seg: VideoSegment,
  targetRatio: number,
  options?: { sampleFps?: number },
): Promise<FacePanResult> {
  const sampleFps = options?.sampleFps ?? 2
  const segLen = segmentTimelineLength(seg)
  if (segLen <= 0) {
    return { keyframes: [], facesFound: 0, samples: 0, note: 'Segment is too short to reframe.' }
  }
  const step = 1 / Math.max(1, sampleFps)
  const positions: number[] = []
  for (let pos = 0; pos <= segLen + 0.001; pos += step) positions.push(pos)
  if (positions[positions.length - 1] < segLen - 0.01) positions.push(segLen)
  const sourceTimes = positions.map((pos) => segmentSourceAt(seg, pos))
  const faces = await detectFaceWindows(file, sourceTimes)
  // Source frame size: probe from the video element via the first
  // detection pass is not exposed, so read it from a fresh load.
  const video = await loadVideoElement(file)
  const sourceW = video.videoWidth
  const sourceH = video.videoHeight
  if (sourceW < 1 || sourceH < 1) {
    return { keyframes: [], facesFound: 0, samples: positions.length, note: 'Could not read the video size.' }
  }
  const keyframes: VideoKeyframe[] = []
  let facesFound = 0
  let lastX = 0
  positions.forEach((pos, i) => {
    const face = faces.get(sourceTimes[i]) ?? null
    let x = lastX
    if (face) {
      facesFound++
      const window = faceReframeWindow(face, sourceW, sourceH, targetRatio)
      // Pan offset: face-window centre minus the frame centre.
      x = window.x + window.w / 2 - 0.5
      lastX = x
    }
    keyframes.push({
      t: Math.round((pos / segLen) * 1000) / 1000,
      x: Math.round(x * 1000) / 1000,
      y: 0,
      scale: 1,
      opacity: 1,
      rotate: 0,
    })
  })
  const note =
    facesFound === 0
      ? 'No face found in this piece — falling back to the centre reframe.'
      : facesFound < positions.length
        ? `Face found in ${facesFound} of ${positions.length} samples; the pan holds the last face position where none was found.`
        : `Face tracked across all ${positions.length} samples.`
  return { keyframes, facesFound, samples: positions.length, note }
}

export interface SpeakerZoomResult {
  /** Video keyframes (t 0..1 of the segment) punching in on loud moments. */
  keyframes: VideoKeyframe[]
  /** Loud moments found. */
  loudMoments: number
  note: string
}

/**
 * Auto-zoom on speaker change (round 5, item 60): energy-based
 * punch-in. RMS per ~0.25 s window of the segment's audio; a window
 * is "loud" when its RMS is above `thresholdDb` AND a local maximum
 * over its neighbours. Each loud moment gets a punch-in keyframe
 * (scale = `zoom`) with release keyframes 0.2 s either side
 * (scale 1). No face detection is involved — this is audio energy
 * only, and the note says so. Returns no keyframes when the audio is
 * flat or silent.
 */
export async function computeSpeakerZoomKeyframes(
  file: File,
  seg: VideoSegment,
  options?: { zoom?: number; windowSeconds?: number; thresholdDb?: number },
): Promise<SpeakerZoomResult> {
  const zoom = Math.max(1.05, Math.min(2, options?.zoom ?? 1.3))
  const windowSeconds = options?.windowSeconds ?? 0.25
  const thresholdDb = options?.thresholdDb ?? -30
  const segLen = segmentTimelineLength(seg)
  if (segLen <= 0) {
    return { keyframes: [], loudMoments: 0, note: 'Segment is too short to auto-zoom.' }
  }
  let mono: { samples: Float32Array; sampleRate: number }
  try {
    mono = await decodeFileToMono(file)
  } catch {
    throw new Error('Could not read audio from this file for auto-zoom.')
  }
  const { samples, sampleRate } = mono
  const windowSize = Math.max(1, Math.round(sampleRate * windowSeconds))
  const threshold = Math.pow(10, thresholdDb / 20)
  // RMS per window, restricted to the segment's source range.
  const windows: { sourceTime: number; rms: number }[] = []
  const startSample = Math.floor(seg.sourceStart * sampleRate)
  const endSample = Math.min(samples.length, Math.ceil(seg.sourceEnd * sampleRate))
  for (let off = startSample; off < endSample; off += windowSize) {
    const end = Math.min(endSample, off + windowSize)
    let sum = 0
    for (let i = off; i < end; i++) sum += samples[i] * samples[i]
    const rms = Math.sqrt(sum / Math.max(1, end - off))
    windows.push({ sourceTime: off / sampleRate, rms })
  }
  if (windows.length < 3) {
    return { keyframes: [], loudMoments: 0, note: 'Not enough audio to measure speaker changes.' }
  }
  const loud: number[] = []
  for (let i = 0; i < windows.length; i++) {
    const rms = windows[i].rms
    if (rms < threshold) continue
    const prev = i > 0 ? windows[i - 1].rms : 0
    const next = i < windows.length - 1 ? windows[i + 1].rms : 0
    if (rms >= prev && rms >= next) loud.push(i)
  }
  // Merge loud windows closer than 0.5 s apart (one punch-in, not a strobe).
  const merged: number[] = []
  for (const idx of loud) {
    const last = merged[merged.length - 1]
    if (last !== undefined && windows[idx].sourceTime - windows[last].sourceTime < 0.5) continue
    merged.push(idx)
  }
  const keyframes: VideoKeyframe[] = []
  const push = (t01: number, scale: number): void => {
    const t = Math.max(0, Math.min(1, t01))
    const last = keyframes[keyframes.length - 1]
    if (last && Math.abs(last.t - t) < 0.01) {
      last.scale = scale
      return
    }
    keyframes.push({ t: Math.round(t * 1000) / 1000, x: 0, y: 0, scale, opacity: 1, rotate: 0 })
  }
  for (const idx of merged) {
    const sourceTime = windows[idx].sourceTime
    const pos = segmentPosFromSource(seg, Math.max(0, sourceTime - seg.sourceStart))
    const t01 = pos / segLen
    const release = 0.2 / segLen
    push(t01 - release, 1)
    push(t01, zoom)
    push(t01 + release, 1)
  }
  keyframes.sort((a, b) => a.t - b.t)
  return {
    keyframes,
    loudMoments: merged.length,
    note:
      merged.length === 0
        ? 'No loud moment stood out from the rest of the audio — no zoom keyframes added.'
        : `${merged.length} loud moment(s) found by audio energy (not face detection); punch-in ${zoom.toFixed(2)}x with 0.2s releases.`,
  }
}
