/**
 * Studio Editor — real export.
 *
 * The edit is rendered in the browser: the composition is drawn
 * frame-by-frame to a canvas (video with rotate / flip / speed, effect
 * filters, fade in/out, text overlays, stickers, picture-in-picture)
 * and the canvas stream is mixed with the audio (video audio + music
 * tracks) and recorded with MediaRecorder into a real video file the
 * user downloads. No fake export, no fake progress.
 *
 * Container depends on the browser: MP4 where the browser supports it
 * (Safari), otherwise WebM (Chrome / Android). Export runs in real
 * time — a 30 s edit takes about 30 s — and the tab must stay visible
 * while it records (requestAnimationFrame stops in a hidden tab).
 */

import {
  applyChromaKey,
  blendComposite,
  captureVideoFrame,
  composedCanvasFilter,
  isFrozenSegment,
  musicFadeFactor,
  outputSize,
  segmentPosFromSource,
  segmentSourceAt,
  segmentSpeedAt,
  segmentTimelineLength,
  segmentTimelineStart,
  stickerVisualState,
  textFontFamily,
  textVisualState,
  voiceEffectRate,
  type EditorEdit,
  type FrameTransition,
  type MaskId,
  type PipOverlay,
  type VideoSegment,
} from './editor-model'
import { isSegmenterLoaded, loadSegmenter, segmentPersonFrame } from './editor-segmentation'

// Re-exported so the preview (Editor.tsx) can import the frame
// snapshot helper and its type from this module too.
export { captureVideoFrame }
export type { FrameTransition }

export interface EditorExportInputs {
  sourceFile: File
  edit: EditorEdit
  /** Long edge in px (720 or 1080). */
  quality: number
  /** music track id -> audio file (in-memory, from the editor). */
  musicFiles: Map<string, File>
  /** pip overlay id -> video file (in-memory, from the editor). */
  pipFiles: Map<string, File>
  /** Second overlay track: pips2 overlay id -> video file. */
  pip2Files?: Map<string, File>
  onProgress: (elapsedSeconds: number, totalSeconds: number) => void
  isCancelled: () => boolean
}

export type EditorExportOutcome =
  | { ok: true; blob: Blob; mimeType: string; container: 'mp4' | 'webm'; seconds: number }
  | { ok: false; cancelled: true }
  | { ok: false; cancelled: false; error: string }

/** Deterministic 0..1 hash of an integer seed (no Math.random). */
function hash01(n: number): number {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453
  return x - Math.floor(x)
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v))
}

/** Options for drawVideoFrame (round 3, §8). */
export interface DrawFrameOptions {
  /** Person-segmentation mask (white = person, black = background), or null. */
  bgMask?: HTMLCanvasElement | null
  /** 'off' | 'cutout' | 'color', default 'off' */
  bgMode?: 'off' | 'cutout' | 'color'
  /** Background replacement colour for 'color' mode, default '#000000' */
  bgColor?: string
}

/**
 * Draw an overlay with a mask (round 3, §4). `draw` receives the context
 * to draw into: the main context for 'none'/'circle'/'rect' (clipped),
 * and a translated offscreen context for 'gradient' (the helper applies
 * the vertical fade and composites the result). A plain `() => void`
 * closure that draws on the passed-in `ctx` also works — the helper
 * always passes a context, so callers that ignore the argument draw
 * exactly as before.
 */
export function withOverlayMask(
  ctx: CanvasRenderingContext2D,
  mask: MaskId,
  x: number,
  y: number,
  w: number,
  h: number,
  draw: (targetCtx: CanvasRenderingContext2D) => void,
): void {
  const m: MaskId = mask ?? 'none'
  if (m === 'none' || w <= 0 || h <= 0) {
    draw(ctx)
    return
  }
  if (m === 'circle') {
    ctx.save()
    ctx.beginPath()
    ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2)
    ctx.clip()
    draw(ctx)
    ctx.restore()
    return
  }
  if (m === 'rect') {
    const ix = x + w * 0.08
    const iy = y + h * 0.08
    const iw = w * 0.84
    const ih = h * 0.84
    ctx.save()
    ctx.beginPath()
    const rr = (
      ctx as unknown as {
        roundRect?: (x: number, y: number, w: number, h: number, r: number) => void
      }
    ).roundRect
    if (rr) rr.call(ctx, ix, iy, iw, ih, 12)
    else ctx.rect(ix, iy, iw, ih)
    ctx.clip()
    draw(ctx)
    ctx.restore()
    return
  }
  // 'gradient': draw to an offscreen canvas the size of the box, fade
  // the bottom out with a destination-in vertical gradient, composite.
  const off = document.createElement('canvas')
  off.width = Math.max(1, Math.round(w))
  off.height = Math.max(1, Math.round(h))
  const octx = off.getContext('2d')
  if (!octx) {
    draw(ctx)
    return
  }
  octx.save()
  octx.translate(-x, -y)
  draw(octx)
  octx.restore()
  const grad = octx.createLinearGradient(0, 0, 0, off.height)
  grad.addColorStop(0, 'rgba(0,0,0,1)')
  grad.addColorStop(0.6, 'rgba(0,0,0,1)')
  grad.addColorStop(1, 'rgba(0,0,0,0)')
  octx.globalCompositeOperation = 'destination-in'
  octx.fillStyle = grad
  octx.fillRect(0, 0, off.width, off.height)
  ctx.drawImage(off, x, y, w, h)
}

/**
 * Glitch slice strips: two thin horizontal strips of `source` offset a
 * few px with 'screen' composite. `strength` 1 = full effect, 0 = none.
 * Seeded per frame time so the strips jump between frames.
 */
function drawGlitchStrips(
  ctx: CanvasRenderingContext2D,
  source: HTMLVideoElement | HTMLCanvasElement,
  sw: number,
  sh: number,
  dw: number,
  dh: number,
  seed: number,
  strength: number,
): void {
  if (strength <= 0) return
  for (let i = 0; i < 2; i += 1) {
    const stripH = dh * 0.04
    const sy = (hash01(seed * 2 + i) - 0.5) * dh * 0.6
    const dx = (hash01(seed * 2 + i + 100) - 0.5) * 24 * strength
    const srcY = Math.max(0, Math.min(sh - (stripH / dh) * sh, ((sy + dh / 2) / dh) * sh))
    const srcH = (stripH / dh) * sh
    if (srcH <= 0) continue
    ctx.save()
    ctx.globalCompositeOperation = 'screen'
    ctx.globalAlpha = 0.5 * strength
    ctx.drawImage(source, 0, srcY, sw, srcH, -dw / 2 + dx, sy - stripH / 2, dw, stripH)
    ctx.restore()
  }
}

/**
 * Draw `source` cover-fitting the output box with the segment's
 * rotate / flip / filter / effect / fade / motion / transition applied.
 * Caller handles the black fill, the previous-frame underlay and any
 * wipe clip; this function owns the transform stack.
 */
function renderTransformedSource(
  ctx: CanvasRenderingContext2D,
  source: HTMLVideoElement | HTMLCanvasElement,
  sw: number,
  sh: number,
  seg: VideoSegment,
  posInSegSeconds: number,
  segLenSeconds: number,
  width: number,
  height: number,
  trans: FrameTransition,
  filterStr: string,
): void {
  const progress = clamp01(trans.progress)
  const rot = seg.rotate
  const swap = rot === 90 || rot === 270
  const boxW = swap ? height : width
  const boxH = swap ? width : height
  // Motion: shake offset (deterministic per frame time).
  let shakeX = 0
  let shakeY = 0
  if (seg.effect === 'shake') {
    const n = Math.floor(posInSegSeconds * 24)
    shakeX = (hash01(n) - 0.5) * 2 * 0.01 * width
    shakeY = (hash01(n + 7) - 0.5) * 2 * 0.01 * height
  }
  // Transition: slide-in from the right (only with a previous frame;
  // without one it falls back to a fade-in, handled via alpha below).
  let slideX = 0
  if (trans.type === 'slide' && trans.prevFrame) slideX = (1 - progress) * width
  ctx.save()
  ctx.translate(width / 2 + shakeX + slideX, height / 2 + shakeY)
  ctx.rotate((rot * Math.PI) / 180)
  // Transition: spin — half a turn, settling as progress -> 1.
  if (trans.type === 'spin') ctx.rotate((1 - progress) * Math.PI)
  ctx.scale(seg.flip ? -1 : 1, 1)
  // Motion: zoom-in extra scale; transition: zoom / zoom-out / spin scale.
  const segLen = segLenSeconds > 0 ? segLenSeconds : 1
  let extraScale = 1
  if (seg.effect === 'zoom-in') {
    extraScale *= 1.12 - 0.12 * clamp01(posInSegSeconds / segLen)
  }
  if (trans.type === 'zoom') extraScale *= 1.15 - 0.15 * progress
  if (trans.type === 'zoom-out') extraScale *= 0.85 + 0.15 * progress
  if (trans.type === 'spin') extraScale *= 0.7 + 0.3 * progress
  const scale = Math.max(boxW / sw, boxH / sh) * extraScale
  const dw = sw * scale
  const dh = sh * scale
  // Fade alpha from the temporal effect.
  let alpha = 1
  const fadeSpan = 0.8
  if (seg.effect === 'fade-in' || seg.effect === 'fade-in-out') {
    alpha = Math.min(alpha, posInSegSeconds / fadeSpan)
  }
  if (seg.effect === 'fade-out' || seg.effect === 'fade-in-out') {
    alpha = Math.min(alpha, Math.max(0, (segLenSeconds - posInSegSeconds) / fadeSpan))
  }
  // Transition alpha: fade is alpha 0->1 over black; dissolve/slide/
  // wipe with no snapshot fall back to a fade-in.
  if (trans.type === 'fade') alpha *= progress
  else if (
    (trans.type === 'dissolve' || trans.type === 'slide' || trans.type === 'wipe') &&
    !trans.prevFrame
  ) {
    alpha *= progress
  }
  ctx.globalAlpha = clamp01(alpha)
  ctx.filter = filterStr
  ctx.drawImage(source, -dw / 2, -dh / 2, dw, dh)
  ctx.filter = 'none'
  ctx.globalAlpha = 1
  // Motion: glitch effect strips.
  if (seg.effect === 'glitch') {
    drawGlitchStrips(ctx, source, sw, sh, dw, dh, Math.floor(posInSegSeconds * 12), 1)
  }
  // Transition: glitch — same strips, strength (1 - progress).
  if (trans.type === 'glitch') {
    drawGlitchStrips(ctx, source, sw, sh, dw, dh, Math.floor(posInSegSeconds * 12), 1 - progress)
  }
  ctx.restore()
}

/**
 * Normalise a person-segmentation mask to an alpha mask: white (person)
 * -> opaque, black (background) -> transparent. `destination-in` reads
 * the ALPHA channel, not luminance, so a mask painted with opaque black
 * would keep the background — converting luminance to alpha makes the
 * contract's "white = person, black = background" semantics hold no
 * matter how the segmenter painted the mask.
 */
function toAlphaMask(mask: HTMLCanvasElement, width: number, height: number): HTMLCanvasElement {
  const out = document.createElement('canvas')
  out.width = width
  out.height = height
  const octx = out.getContext('2d')
  if (!octx) return mask
  octx.drawImage(mask, 0, 0, width, height)
  const image = octx.getImageData(0, 0, width, height)
  const data = image.data
  for (let i = 0; i < data.length; i += 4) {
    data[i + 3] = Math.round((data[i] + data[i + 1] + data[i + 2]) / 3)
  }
  octx.putImageData(image, 0, 0)
  return out
}

/**
 * Draw one video frame into a canvas with the segment's rotate / flip /
 * filter / colour adjustment / effect / fade / motion / transition
 * applied, cover-fitting the output box. Shared by the live preview and
 * the export render, so what you see is what exports.
 *
 * Order: look filter + colour adjust (seg.filter, seg.color), fade alpha
 * (seg.effect), motion (seg.effect zoom-in/shake/glitch), then transition
 * compositing. With no transition argument (or type 'none') the output
 * is identical to the previous behaviour for a segment with filter
 * 'none' and a neutral colour adjustment.
 *
 * `opts` (round 3, §8): when a person-segmentation mask is supplied and
 * the effective background mode is not 'off', the frame is drawn to an
 * offscreen canvas with the filters applied, masked, then drawn with
 * the segment's transforms. When no mask is supplied, the frame is
 * drawn normally — never a crash, never a blank frame.
 */
export function drawVideoFrame(
  ctx: CanvasRenderingContext2D,
  video: HTMLVideoElement,
  seg: VideoSegment,
  posInSegSeconds: number,
  segLenSeconds: number,
  width: number,
  height: number,
  transition?: FrameTransition,
  opts?: DrawFrameOptions,
): void {
  ctx.save()
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, width, height)
  const trans: FrameTransition = transition ?? { type: 'none', progress: 0, prevFrame: null }
  const progress = clamp01(trans.progress)
  // Previous segment's last frame underneath, for dissolve / slide /
  // wipe / spin.
  if (
    (trans.type === 'dissolve' || trans.type === 'slide' || trans.type === 'wipe' || trans.type === 'spin') &&
    trans.prevFrame
  ) {
    const pf = trans.prevFrame
    const pScale = Math.max(width / pf.width, height / pf.height)
    const pdw = pf.width * pScale
    const pdh = pf.height * pScale
    ctx.drawImage(pf, (width - pdw) / 2, (height - pdh) / 2, pdw, pdh)
  }
  if (video.readyState >= 2 && video.videoWidth > 0) {
    const composed = composedCanvasFilter(seg.filter ?? 'none', seg.color)
    // Background-removal path: mask supplied + effective mode not 'off'.
    const segMode = seg.removeBackground ? (seg.bgMode ?? 'off') : 'off'
    const effectiveMode = opts?.bgMode ?? segMode
    const bgColor = opts?.bgColor ?? seg.bgColor ?? '#000000'
    if (opts?.bgMask && effectiveMode !== 'off') {
      const off = document.createElement('canvas')
      off.width = width
      off.height = height
      const octx = off.getContext('2d')
      if (octx) {
        const vw = video.videoWidth
        const vh = video.videoHeight
        const scale = Math.max(width / vw, height / vh)
        const dw = vw * scale
        const dh = vh * scale
        octx.filter = composed
        octx.drawImage(video, (width - dw) / 2, (height - dh) / 2, dw, dh)
        octx.filter = 'none'
        // destination-in reads alpha, so normalise the mask first.
        const alphaMask = toAlphaMask(opts.bgMask, width, height)
        if (effectiveMode === 'cutout') {
          octx.globalCompositeOperation = 'destination-in'
          octx.drawImage(alphaMask, 0, 0, width, height)
          octx.globalCompositeOperation = 'source-over'
        } else {
          // 'color': keep the masked person, fill the rest with bgColor.
          const person = document.createElement('canvas')
          person.width = width
          person.height = height
          const pctx = person.getContext('2d')
          if (pctx) {
            pctx.drawImage(off, 0, 0)
            pctx.globalCompositeOperation = 'destination-in'
            pctx.drawImage(alphaMask, 0, 0, width, height)
            octx.globalCompositeOperation = 'source-over'
            octx.fillStyle = bgColor
            octx.fillRect(0, 0, width, height)
            octx.drawImage(person, 0, 0)
          }
        }
        // Draw the masked frame with the segment's transforms; the
        // filter is already baked into the offscreen canvas.
        if (trans.type === 'wipe' && trans.prevFrame) {
          ctx.save()
          ctx.beginPath()
          ctx.rect(0, 0, width * progress, height)
          ctx.clip()
          renderTransformedSource(ctx, off, width, height, seg, posInSegSeconds, segLenSeconds, width, height, trans, 'none')
          ctx.restore()
        } else {
          renderTransformedSource(ctx, off, width, height, seg, posInSegSeconds, segLenSeconds, width, height, trans, 'none')
        }
      }
    } else if (trans.type === 'wipe' && trans.prevFrame) {
      // Wipe: current frame revealed left-to-right over the previous one.
      ctx.save()
      ctx.beginPath()
      ctx.rect(0, 0, width * progress, height)
      ctx.clip()
      renderTransformedSource(ctx, video, video.videoWidth, video.videoHeight, seg, posInSegSeconds, segLenSeconds, width, height, trans, composed)
      ctx.restore()
    } else {
      renderTransformedSource(ctx, video, video.videoWidth, video.videoHeight, seg, posInSegSeconds, segLenSeconds, width, height, trans, composed)
    }
  }
  ctx.restore()
}

function pickMimeType(): { mimeType: string; container: 'mp4' | 'webm' } {
  const candidates: { mimeType: string; container: 'mp4' | 'webm' }[] = [
    { mimeType: 'video/mp4;codecs="avc1.42E01E,mp4a.40.2"', container: 'mp4' },
    { mimeType: 'video/mp4', container: 'mp4' },
    { mimeType: 'video/webm;codecs=vp9,opus', container: 'webm' },
    { mimeType: 'video/webm;codecs=vp8,opus', container: 'webm' },
    { mimeType: 'video/webm', container: 'webm' },
  ]
  for (const c of candidates) {
    try {
      if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(c.mimeType)) {
        return c
      }
    } catch {
      // Ignore and try the next one.
    }
  }
  return { mimeType: '', container: 'webm' }
}

function loadMedia(
  url: string,
  kind: 'video' | 'audio',
): Promise<HTMLVideoElement | HTMLAudioElement> {
  return new Promise((resolve, reject) => {
    const el =
      kind === 'video' ? document.createElement('video') : document.createElement('audio')
    el.preload = 'auto'
    el.src = url
    const onLoaded = () => {
      el.removeEventListener('loadedmetadata', onLoaded)
      el.removeEventListener('error', onError)
      resolve(el)
    }
    const onError = () => {
      el.removeEventListener('loadedmetadata', onLoaded)
      el.removeEventListener('error', onError)
      reject(new Error(kind === 'video' ? 'Could not load the source video.' : 'Could not load an audio file.'))
    }
    el.addEventListener('loadedmetadata', onLoaded)
    el.addEventListener('error', onError)
  })
}

export async function renderEditorExport(
  inputs: EditorExportInputs,
): Promise<EditorExportOutcome> {
  const { sourceFile, edit, quality, musicFiles, pipFiles, pip2Files, onProgress, isCancelled } = inputs
  const total = edit.segments.reduce((sum, s) => sum + segmentTimelineLength(s), 0)
  if (total <= 0) return { ok: false, cancelled: false, error: 'Nothing to export — the timeline is empty.' }
  if (typeof MediaRecorder === 'undefined') {
    return { ok: false, cancelled: false, error: 'This browser cannot record video (MediaRecorder is unavailable).' }
  }

  const sourceUrl = URL.createObjectURL(sourceFile)
  const ownedUrls: string[] = [sourceUrl]
  let audioCtx: AudioContext | null = null
  let raf = 0
  let recorder: MediaRecorder | null = null

  try {
    const video = (await loadMedia(sourceUrl, 'video')) as HTMLVideoElement
    video.playsInline = true
    const size = outputSize(edit.ratio, quality, video.videoWidth, video.videoHeight)
    const canvas = document.createElement('canvas')
    canvas.width = size.width
    canvas.height = size.height
    const ctx = canvas.getContext('2d')
    if (!ctx) return { ok: false, cancelled: false, error: 'This browser could not create the export canvas.' }

    // --- background removal: the segmenter must be loaded before the
    // export starts, so the export matches the preview. The editor
    // toggle only enables after a successful load, so this is a safety
    // net — if it fails here, fail honestly rather than exporting a
    // video that silently drops the effect.
    const needsBgRemoval = edit.segments.some(
      (s) => s.removeBackground && (s.bgMode ?? 'off') !== 'off',
    )
    if (needsBgRemoval && !isSegmenterLoaded()) {
      try {
        await loadSegmenter()
      } catch {
        return {
          ok: false,
          cancelled: false,
          error:
            'Background removal could not load — check your connection and try again, or turn it off for the affected pieces.',
        }
      }
    }

    // --- audio graph: video audio + music tracks -> recorder + speakers
    let streamDest: MediaStreamAudioDestinationNode | null = null
    let videoGain: GainNode | null = null
    const musicNodes: { el: HTMLAudioElement; gain: GainNode; trackId: string; rate: number }[] = []
    try {
      audioCtx = new AudioContext()
      streamDest = audioCtx.createMediaStreamDestination()
      const videoSource = audioCtx.createMediaElementSource(video)
      videoGain = audioCtx.createGain()
      videoSource.connect(videoGain)
      videoGain.connect(streamDest)
      videoGain.connect(audioCtx.destination)
      for (const track of edit.music) {
        let url: string | null = null
        if (track.kind === 'detached') {
          // Detached audio comes from the project video file itself.
          url = sourceUrl
        } else {
          // 'music' and 'voiceover' are backed by a File in musicFiles.
          const file = musicFiles.get(track.id)
          if (!file) continue
          url = URL.createObjectURL(file)
          ownedUrls.push(url)
        }
        const el = (await loadMedia(url, 'audio')) as HTMLAudioElement
        // Voice effect (§12): playbackRate + preservesPitch=false.
        // The element then advances rate× faster; the sync math in the
        // draw loop seeks to sourceOffset + elapsed * rate.
        const rate = voiceEffectRate(track.voiceEffect)
        el.playbackRate = rate
        el.preservesPitch = false
        const source = audioCtx.createMediaElementSource(el)
        const gain = audioCtx.createGain()
        gain.gain.value = track.volume
        // Noise reduction (§12): high-pass 120 Hz + compressor between
        // the media source and the gain node.
        if (track.noiseReduction) {
          const highPass = audioCtx.createBiquadFilter()
          highPass.type = 'highpass'
          highPass.frequency.value = 120
          const compressor = audioCtx.createDynamicsCompressor()
          source.connect(highPass)
          highPass.connect(compressor)
          compressor.connect(gain)
        } else {
          source.connect(gain)
        }
        gain.connect(streamDest)
        gain.connect(audioCtx.destination)
        musicNodes.push({ el, gain, trackId: track.id, rate })
      }
      await audioCtx.resume()
    } catch {
      // Audio graph failed (e.g. no audio hardware) — fall back to
      // video-only export rather than failing the whole render.
      audioCtx = null
      streamDest = null
      videoGain = null
    }

    // --- picture-in-picture elements (muted; only the picture is used)
    // PIP nodes are keyed by overlay id, so the two tracks never collide.
    const pipNodes: { el: HTMLVideoElement; overlayId: string }[] = []
    const loadPipTrack = async (pips: PipOverlay[], files: Map<string, File>): Promise<void> => {
      for (const pip of pips) {
        const file = files.get(pip.id)
        if (!file) continue
        const url = URL.createObjectURL(file)
        ownedUrls.push(url)
        const el = (await loadMedia(url, 'video')) as HTMLVideoElement
        el.muted = true
        el.playsInline = true
        pipNodes.push({ el, overlayId: pip.id })
      }
    }
    await loadPipTrack(edit.pips, pipFiles)
    await loadPipTrack(edit.pips2 ?? [], pip2Files ?? new Map())

    // Pre-roll overlay videos so they are buffered when the export
    // starts (otherwise the first ~0.5–1 s of the export has no
    // overlays while they warm up). Best-effort: never fail the
    // export if an overlay never becomes ready.
    const preRollPip = (el: HTMLVideoElement): Promise<void> =>
      new Promise((resolve) => {
        if (el.readyState >= 3) {
          resolve()
          return
        }
        let done = false
        const finish = () => {
          if (done) return
          done = true
          el.removeEventListener('canplay', finish)
          resolve()
        }
        el.addEventListener('canplay', finish)
        setTimeout(finish, 5000)
      })
    await Promise.all(pipNodes.map((n) => preRollPip(n.el)))

    const { mimeType, container } = pickMimeType()
    const canvasStream = canvas.captureStream(30)
    const combined = new MediaStream([
      ...canvasStream.getVideoTracks(),
      ...(streamDest ? streamDest.stream.getAudioTracks() : []),
    ])
    recorder = mimeType
      ? new MediaRecorder(combined, { mimeType, videoBitsPerSecond: 8_000_000 })
      : new MediaRecorder(combined, { videoBitsPerSecond: 8_000_000 })
    const chunks: Blob[] = []
    const stopped = new Promise<void>((resolve) => {
      recorder?.addEventListener('stop', () => resolve())
    })
    recorder.addEventListener('dataavailable', (e) => {
      if (e.data.size > 0) chunks.push(e.data)
    })
    recorder.start(250)

    const startedAt = performance.now()
    const deadline = startedAt + (total + 60) * 1000
    let finished = false
    let activeSegmentIndex = -1
    /** Wall-clock entry time of the active frozen segment, if any. */
    let freezeEnteredAt: number | null = null
    /** Wall-clock entry time of the active reversed segment, if any. */
    let reversedEnteredAt: number | null = null
    /** Transition snapshot of the previous segment's last frame. */
    let transitionSnapshot: HTMLCanvasElement | null = null
    /** Segment index the snapshot belongs to (the incoming segment). */
    let transitionSnapshotForIndex = -1

    /** Last fully composed export frame, re-drawn while a reversed
     * segment is seeking so the video track stays full-length. */
    let lastFrameCanvas: HTMLCanvasElement | null = null

    /** Background-removal mask cache. The module's mask canvas is reused
     * across calls, so we keep our own copy (drawn synchronously when a
     * segmentation resolves) and never hold its reference. Masks are
     * requested at most ~10/s, keyed by the video clock — the export
     * draws the latest mask while a newer one is in flight, exactly
     * like the preview does. */
    let bgMaskCanvas: HTMLCanvasElement | null = null
    let bgMaskKey = -1
    let bgMaskPending = false
    const updateBgMask = (s: VideoSegment, v: HTMLVideoElement): DrawFrameOptions | undefined => {
      if (!s.removeBackground || (s.bgMode ?? 'off') === 'off') return undefined
      const key = Math.round(v.currentTime * 10)
      if (key !== bgMaskKey && !bgMaskPending) {
        bgMaskPending = true
        void segmentPersonFrame(v, size.width, size.height)
          .then((mask) => {
            bgMaskPending = false
            if (!mask) return
            if (!bgMaskCanvas) {
              bgMaskCanvas = document.createElement('canvas')
              bgMaskCanvas.width = size.width
              bgMaskCanvas.height = size.height
            }
            const mctx = bgMaskCanvas.getContext('2d')
            if (!mctx) return
            mctx.clearRect(0, 0, size.width, size.height)
            mctx.drawImage(mask, 0, 0, size.width, size.height)
            bgMaskKey = key
          })
          .catch(() => {
            bgMaskPending = false
          })
      }
      if (!bgMaskCanvas || bgMaskKey < 0) return undefined
      return { bgMask: bgMaskCanvas, bgMode: s.bgMode, bgColor: s.bgColor }
    }

    const finish = (outcome: EditorExportOutcome): EditorExportOutcome => {
      finished = true
      return outcome
    }

    /** Clamp a seek target just inside the file. Seeking to exactly
     * `video.duration` never settles in some Chromium builds, and a
     * reversed segment's entry seek targets sourceEnd — which IS the
     * file duration when the last piece is reversed — so the whole
     * reversed tail would come out as one held frame. */
    const clampSeekTarget = (t: number): number => {
      if (Number.isFinite(video.duration) && video.duration > 0.1) {
        return Math.min(t, video.duration - 0.05)
      }
      return t
    }

    /** Start (or restart) segment `index`: seek + play, hold a freeze, or step a reversed segment backwards. */
    const enterSegment = (index: number): void => {
      activeSegmentIndex = index
      const s = edit.segments[index]
      // Reversed segments are muted: audio reversal is not supported
      // in this browser export (round 3, §7).
      if (videoGain) videoGain.gain.value = s.reversed ? 0 : s.volume
      if (isFrozenSegment(s)) {
        freezeEnteredAt = performance.now()
        reversedEnteredAt = null
        void video.pause()
        if (Math.abs(video.currentTime - s.sourceStart) > 0.05) {
          video.currentTime = s.sourceStart
        }
      } else if (s.reversed) {
        reversedEnteredAt = performance.now()
        freezeEnteredAt = null
        void video.pause()
        const startSrc = clampSeekTarget(segmentSourceAt(s, 0))
        if (Math.abs(video.currentTime - startSrc) > 0.05) {
          video.currentTime = startSrc
        }
      } else {
        freezeEnteredAt = null
        reversedEnteredAt = null
        video.playbackRate = segmentSpeedAt(s, 0)
        video.volume = 1
        if (Math.abs(video.currentTime - s.sourceStart) > 0.05) {
          video.currentTime = s.sourceStart
        }
        void video.play().catch(() => undefined)
      }
    }

    const outcome = await new Promise<EditorExportOutcome>((resolve) => {
      const draw = () => {
        if (finished) return
        if (isCancelled()) {
          void video.pause()
          resolve(finish({ ok: false, cancelled: true }))
          return
        }
        if (performance.now() > deadline) {
          void video.pause()
          resolve(finish({ ok: false, cancelled: false, error: 'Export timed out.' }))
          return
        }
        const now = performance.now()
        // Start the first segment.
        if (activeSegmentIndex < 0) enterSegment(0)
        let seg = edit.segments[activeSegmentIndex]
        let segStart = segmentTimelineStart(edit, activeSegmentIndex)
        let segLen = segmentTimelineLength(seg)
        let timelinePos: number
        if (seg.reversed) {
          // Reversed: driven by the VIDEO clock, not the wall clock.
          // The entry seek to the segment's far end (sourceEnd) can
          // take longer than the segment's wall-clock life on
          // software decode — a single-keyframe VP9 file re-decodes
          // from the start on every seek — and a wall-clock deadline
          // drops the whole segment as one frozen frame (the Bug-1
          // re-verification proved it: 35 identical frames, source
          // stuck at 1.40 s, no reversed frame ever drawn). Driving
          // by the clock makes the export wait for the picture
          // instead: the timeline only advances as reversed frames
          // settle, so the reversed motion is real and the duration
          // stays correct. The export runs slower in that case; the
          // deadline (total + 60 s) still caps it.
          if (reversedEnteredAt === null) {
            reversedEnteredAt = now
            void video.pause()
            const startSrc = clampSeekTarget(segmentSourceAt(seg, 0))
            if (Math.abs(video.currentTime - startSrc) > 0.05) {
              video.currentTime = startSrc
            }
          }
          const videoTime = video.currentTime
          // Before the entry seek settles, the clock still shows the
          // previous segment's position (below sourceStart) — the
          // mirror math would map that to the segment END and end the
          // export early. Hold at the segment start until the entry
          // seek lands.
          const entered = videoTime >= seg.sourceStart - 0.05
          timelinePos = entered
            ? segStart + segmentPosFromSource(seg, Math.max(0, videoTime - seg.sourceStart))
            : segStart
          if (entered && !video.seeking && (videoTime <= seg.sourceStart + 0.03 || timelinePos >= segStart + segLen)) {
            if (activeSegmentIndex + 1 < edit.segments.length) {
              transitionSnapshot = captureVideoFrame(video, seg)
              transitionSnapshotForIndex = activeSegmentIndex + 1
              enterSegment(activeSegmentIndex + 1)
              seg = edit.segments[activeSegmentIndex]
              segStart = segmentTimelineStart(edit, activeSegmentIndex)
              segLen = segmentTimelineLength(seg)
              timelinePos = segStart
            } else {
              timelinePos = total
            }
          }
          // NOTE: the next backwards step-seek is issued AFTER the
          // draw (end of the tick), so the freshly settled frame is
          // actually shown before we seek away from it.
        } else if (isFrozenSegment(seg)) {
          // Wall-clock driven: frozen holds sourceStart while the
          // playhead advances by wall-clock time.
          let enteredAt = freezeEnteredAt
          if (enteredAt === null) {
            enteredAt = now
            freezeEnteredAt = now
            void video.pause()
            if (Math.abs(video.currentTime - seg.sourceStart) > 0.05) {
              video.currentTime = seg.sourceStart
            }
          }
          const elapsed = (now - enteredAt) / 1000
          if (elapsed >= seg.freezeSeconds) {
            if (activeSegmentIndex + 1 < edit.segments.length) {
              transitionSnapshot = captureVideoFrame(video, seg)
              transitionSnapshotForIndex = activeSegmentIndex + 1
              enterSegment(activeSegmentIndex + 1)
              seg = edit.segments[activeSegmentIndex]
              segStart = segmentTimelineStart(edit, activeSegmentIndex)
              segLen = segmentTimelineLength(seg)
              timelinePos = segStart
            } else {
              timelinePos = total
            }
          } else {
            timelinePos = segStart + elapsed
          }
        } else {
          const videoTime = video.currentTime
          // Timeline position is driven by the video itself, so the
          // render never drifts from the picture.
          timelinePos = segStart + segmentPosFromSource(seg, Math.max(0, videoTime - seg.sourceStart))
          // Segment finished: move to the next one (unless a seek is
          // still in flight — re-checking during a seek would skip
          // segments, so the seeking guard matters).
          if (!video.seeking && (videoTime >= seg.sourceEnd - 0.03 || timelinePos >= segStart + segLen)) {
            if (activeSegmentIndex + 1 < edit.segments.length) {
              // Capture the outgoing frame BEFORE seeking, for the
              // incoming segment's transition.
              transitionSnapshot = captureVideoFrame(video, seg)
              transitionSnapshotForIndex = activeSegmentIndex + 1
              enterSegment(activeSegmentIndex + 1)
              // Re-read the segment: the frame below and the end check
              // must use the NEW piece, not the one that just ended.
              seg = edit.segments[activeSegmentIndex]
              segStart = segmentTimelineStart(edit, activeSegmentIndex)
              segLen = segmentTimelineLength(seg)
              timelinePos = segStart
            } else {
              timelinePos = total
            }
          }
        }
        if (video.paused && !isFrozenSegment(seg) && !seg.reversed && timelinePos < total - 0.01) {
          void video.play().catch(() => undefined)
        }
        const posInSeg = Math.max(0, timelinePos - segStart)

        // Playback rate follows the speed curve, per frame.
        // Frozen and reversed segments stay paused (wall-clock driven).
        if (!isFrozenSegment(seg) && !seg.reversed) {
          video.playbackRate = segmentSpeedAt(seg, posInSeg)
        }

        // Transition into this segment, during its opening window.
        const trans = seg.transition ?? { type: 'none', duration: 0.5 }
        let frameTransition: FrameTransition | undefined
        if (activeSegmentIndex > 0 && trans.type !== 'none' && posInSeg < trans.duration) {
          frameTransition = {
            type: trans.type,
            progress: clamp01(posInSeg / trans.duration),
            prevFrame: transitionSnapshotForIndex === activeSegmentIndex ? transitionSnapshot : null,
          }
        }

        // --- draw the frame (same helper as the live preview)
        // Reversed segments: while a seek is in flight, re-draw the last
        // composed frame instead of skipping the tick — captureStream
        // only emits a frame when the canvas is painted, so skipping
        // ticks would leave the exported video track shorter than the
        // audio (the reversed tail would have no picture).
        if (seg.reversed && video.seeking) {
          if (lastFrameCanvas) ctx.drawImage(lastFrameCanvas, 0, 0)
          else {
            ctx.fillStyle = '#000'
            ctx.fillRect(0, 0, size.width, size.height)
          }
        } else {
          // Background removal for this frame (throttled mask, cached —
          // the first frames of a segment draw unmasked until the first
          // mask resolves, then every frame uses the latest mask).
          const frameOpts = updateBgMask(seg, video)
          drawVideoFrame(ctx, video, seg, posInSeg, segLen, size.width, size.height, frameTransition, frameOpts)
        }

        // --- text overlays
        for (const text of edit.texts) {
          if (timelinePos < text.start || timelinePos >= text.start + text.duration) continue
          const vs = textVisualState(text, timelinePos - text.start)
          if (vs.alpha <= 0 || vs.text.length === 0) continue
          const fontPx = Math.max(10, text.size * size.height) * vs.scale
          const fontFamily = textFontFamily(text.font)
          const fontStr = `${text.bold ? '700' : '400'} ${fontPx}px ${fontFamily}`
          ctx.font = fontStr
          ctx.textAlign = 'center'
          ctx.textBaseline = 'middle'
          const px = vs.x * size.width
          const py = vs.y * size.height
          const textW = ctx.measureText(vs.text).width
          const padX = fontPx * 0.3
          const padY = fontPx * 0.25
          const hasBar = text.style === 'bar' || text.style === 'highlight'
          const bw = hasBar ? textW + padX * 2 : textW
          const bh = hasBar ? fontPx + padY * 2 : fontPx
          const bx = px - bw / 2
          const by = py - bh / 2
          // Mask box: pad by the stroke + glyph overhang so a circle
          // mask never clips the first/last glyph (the preview masks
          // the padded HTML element, so the export must match it).
          const mbx = bx - padX
          const mby = by - padY
          const mbw = bw + padX * 2
          const mbh = bh + padY * 2
          withOverlayMask(ctx, text.mask ?? 'none', mbx, mby, mbw, mbh, (c) => {
            c.save()
            c.globalAlpha = vs.alpha
            c.globalCompositeOperation = blendComposite(text.blend ?? 'normal')
            c.font = fontStr
            c.textAlign = 'center'
            c.textBaseline = 'middle'
            c.lineWidth = Math.max(2, fontPx * 0.08)
            if (hasBar) {
              c.fillStyle = text.style === 'bar' ? 'rgba(0,0,0,0.55)' : '#facc15'
              const roundRect = (
                c as unknown as {
                  roundRect?: (x: number, y: number, w: number, h: number, r: number) => void
                }
              ).roundRect
              if (roundRect) {
                c.beginPath()
                roundRect.call(c, bx, by, bw, bh, fontPx * 0.25)
                c.fill()
              } else {
                c.fillRect(bx, by, bw, bh)
              }
            }
            if (text.style === 'outline') {
              c.strokeStyle = text.color
              c.strokeText(vs.text, px, py)
            } else {
              c.strokeStyle = 'rgba(0,0,0,0.75)'
              c.fillStyle = text.color
              c.strokeText(vs.text, px, py)
              c.fillText(vs.text, px, py)
            }
            c.restore()
          })
        }
        // --- stickers
        for (const sticker of edit.stickers) {
          if (timelinePos < sticker.start || timelinePos >= sticker.start + sticker.duration) continue
          const vs = stickerVisualState(sticker, timelinePos - sticker.start)
          if (vs.opacity <= 0) continue
          const fontPx = Math.max(12, 0.14 * size.height * vs.scale)
          const cx = vs.x * size.width
          const cy = vs.y * size.height
          // Mask box: pad ~15% so a circle mask never clips a glyph
          // that overhangs its em box.
          const mPad = fontPx * 0.15
          withOverlayMask(ctx, sticker.mask ?? 'none', cx - fontPx / 2 - mPad, cy - fontPx / 2 - mPad, fontPx + mPad * 2, fontPx + mPad * 2, (c) => {
            c.save()
            c.globalAlpha = vs.opacity
            c.globalCompositeOperation = blendComposite(sticker.blend ?? 'normal')
            c.font = `${fontPx}px system-ui, sans-serif`
            c.textAlign = 'center'
            c.textBaseline = 'middle'
            c.fillText(sticker.glyph, cx, cy)
            c.restore()
          })
        }
        // --- picture-in-picture (both overlay tracks, same rules)
        const drawPipTrack = (pips: PipOverlay[]): void => {
          for (const pip of pips) {
            if (timelinePos < pip.start || timelinePos >= pip.start + pip.duration) continue
            const node = pipNodes.find((n) => n.overlayId === pip.id)
            if (!node || node.el.readyState < 2) continue
            const el = node.el
            const want = timelinePos - pip.start
            if (el.paused) void el.play().catch(() => undefined)
            else if (Math.abs(el.currentTime - want) > 0.4) el.currentTime = want
            const pw = pip.w * size.width
            const ph = (pw * el.videoHeight) / Math.max(1, el.videoWidth)
            const px = pip.x * size.width
            const py = pip.y * size.height
            // Chroma key (§3): key the frame on an offscreen canvas first.
            let source: HTMLVideoElement | HTMLCanvasElement = el
            if (pip.chroma?.enabled && el.videoWidth > 0) {
              const off = document.createElement('canvas')
              off.width = el.videoWidth
              off.height = el.videoHeight
              const octx = off.getContext('2d')
              if (octx) {
                octx.drawImage(el, 0, 0)
                source = applyChromaKey(off, pip.chroma)
              }
            }
            withOverlayMask(ctx, pip.mask ?? 'none', px, py, pw, ph, (c) => {
              c.save()
              c.globalAlpha = pip.opacity ?? 1
              c.globalCompositeOperation = blendComposite(pip.blend ?? 'normal')
              c.drawImage(source, px, py, pw, ph)
              c.restore()
            })
          }
        }
        drawPipTrack(edit.pips)
        drawPipTrack(edit.pips2 ?? [])
        // Snapshot the composed frame (video + overlays) so a reversed
        // seek can re-draw it while the video element settles — see
        // the reversed branch above.
        if (!lastFrameCanvas) {
          lastFrameCanvas = document.createElement('canvas')
          lastFrameCanvas.width = size.width
          lastFrameCanvas.height = size.height
        }
        const lctx = lastFrameCanvas.getContext('2d')
        if (lctx) lctx.drawImage(canvas, 0, 0)
        // --- music sync (gain updated EVERY frame for fades)
        for (const node of musicNodes) {
          const track = edit.music.find((m) => m.id === node.trackId)
          if (!track) continue
          node.gain.gain.value = track.volume * musicFadeFactor(track, timelinePos - track.start)
          const inside = timelinePos >= track.start && timelinePos < track.start + track.duration
          if (inside) {
            // Voice effect (§12): the element advances rate× faster, so
            // seek to sourceOffset + elapsed * rate.
            const want = track.sourceOffset + (timelinePos - track.start) * node.rate
            if (node.el.paused) {
              node.el.currentTime = want
              void node.el.play().catch(() => undefined)
            } else if (Math.abs(node.el.currentTime - want) > 0.4) {
              node.el.currentTime = want
            }
          } else if (!node.el.paused) {
            node.el.pause()
          }
        }

        onProgress(Math.min(total, timelinePos), total)

        // --- end of timeline? Timeline-based, so frozen segments end
        // correctly; the video-clock fallback only applies to the last
        // non-frozen segment if its clock stops just short of the end.
        const ended =
          // A reversed last segment must not end while its entry
          // seek is still in flight: before the seek lands, the
          // clock can already sit at/above sourceStart (notably when
          // sourceStart is ~0), and the mirror math would map that
          // to the segment END and end the export before any reversed
          // frame is drawn.
          (timelinePos >= total - 0.02 && !(seg.reversed && video.seeking)) ||
          (activeSegmentIndex === edit.segments.length - 1 &&
            !isFrozenSegment(seg) &&
            !seg.reversed &&
            video.currentTime >= (seg?.sourceEnd ?? 0) - 0.05)
        if (ended) {
          void video.pause()
          for (const node of musicNodes) node.el.pause()
          for (const node of pipNodes) node.el.pause()
          resolve(finish({ ok: true, blob: new Blob([], { type: mimeType }), mimeType, container, seconds: total }))
          return
        }
        // Reversed step-seek (AFTER the draw): step the video
        // backwards by one output frame's worth of timeline, so the
        // next settled frame is the next reversed frame. Issuing it
        // here — after the freshly settled frame was drawn — is what
        // makes the tail show real reversed motion instead of one
        // held frame: a seek issued before the draw leaves the video
        // `seeking` on every tick and drawVideoFrame never runs.
        if (seg.reversed && !video.seeking && timelinePos < total - 0.01) {
          const posInSeg = Math.max(0, timelinePos - segStart)
          const nextSrc = clampSeekTarget(segmentSourceAt(seg, Math.min(segLen, posInSeg + 1 / 30)))
          if (Math.abs(video.currentTime - nextSrc) > 0.01) {
            video.currentTime = nextSrc
          }
        }
        raf = requestAnimationFrame(draw)
      }
      raf = requestAnimationFrame(draw)
    })

    // Stop the recorder and collect the file (unless cancelled).
    if (recorder.state !== 'inactive') {
      recorder.stop()
      await stopped
    }
    cancelAnimationFrame(raf)
    void video.pause()
    for (const node of musicNodes) node.el.pause()
    for (const node of pipNodes) node.el.pause()
    if (audioCtx) void audioCtx.close()

    if (!outcome.ok) return outcome
    const blob = new Blob(chunks, { type: mimeType || 'video/webm' })
    if (blob.size === 0) {
      return { ok: false, cancelled: false, error: 'Export finished but the recording was empty.' }
    }
    return { ok: true, blob, mimeType: blob.type, container, seconds: total }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Export failed.'
    return { ok: false, cancelled: false, error: message }
  } finally {
    cancelAnimationFrame(raf)
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.stop()
      } catch {
        // Already stopped.
      }
    }
    for (const url of ownedUrls) URL.revokeObjectURL(url)
    if (audioCtx) void audioCtx.close().catch(() => undefined)
  }
}


